import "server-only";
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { sessionSecret, signupEnabled } from "./config";
import { ensure, smallStore } from "./connector/store";
import { validUsername } from "./team";

// Invite-only sign-up, kept in the "signup" Netlify Blobs store as three small
// documents, each changed only when it is still the version just read, so two
// changes at once can never both land on the same version:
//
// - "people": who was let in through sign-up, beside the server's fixed list,
//   each matched by GitHub's numeric account id once they have signed in.
// - "invitations": invitation links Brandon made. Only a SHA-256 hash of each
//   link's code is kept; the code itself is shown once, when the link is made.
// - "requests": requests for access from the signed-out home page, until
//   Brandon approves or declines them, or for 90 days. Declining deletes them.
//
// Plus "rate/<day>/<keyed hash>" entries holding only the times of one network
// address's requests that day, and "rate/<day>/everyone" for all of them.
// Earlier days are deleted.
//
// While SIGNUP_ENABLED is off, invitations and requests are refused and the
// people list is not read at all, so only the fixed list gets in.

export const INVITATION_DAYS = [1, 3, 7, 14] as const;
export const NOTE_LIMIT = 80;
export const ABOUT_LIMIT = 280;
export const EMAIL_LIMIT = 254;
export const REQUEST_DAYS = 90;
const MAX_PEOPLE = 500;
const MAX_OPEN_INVITATIONS = 100;
const MAX_REQUESTS = 200;
const KEEP_CLOSED_INVITATIONS_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_PER_HOUR = 3;
const RATE_PER_DAY = 6;
const EVERYONE_PER_HOUR = 20;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type GitHubAccount = { login: string; id: number };

export type Person = {
  login: string;
  githubId?: number; // recorded at redemption, or at the first sign-in after an approval
  addedAt: string;
  via: "invitation" | "request";
  by: string; // the admin who made the invitation or approved the request
  email?: string; // from an approved request, so Brandon can write to them
  note?: string;
};
export type InvitationRecord = {
  id: string;
  hash: string;
  note: string;
  by: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  usedBy?: string;
  added?: boolean; // the person was added after the invitation was used
  revokedAt?: string;
};
export type InvitationStatus = "open" | "used" | "revoked" | "expired";
export type AccessRequest = { id: string; login: string; email: string; about: string; at: string };

type People = { people: Record<string, Person> };
type Invitations = { items: InvitationRecord[] };
type Requests = { items: AccessRequest[] };
type Rate = { times: number[] };

const PEOPLE = "people";
const INVITATIONS = "invitations";
const REQUESTS = "requests";
const noPeople = (): People => ({ people: {} });
const noInvitations = (): Invitations => ({ items: [] });
const noRequests = (): Requests => ({ items: [] });

const iso = (ms: number) => new Date(ms).toISOString();
const newId = () => randomBytes(9).toString("base64url");
const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

// --- The store ---------------------------------------------------------------

// Keys this process has already created, so reading them never asks the store
// for a missing key (see `ensure` in the connector's store).
const seeded = new Set<string>();

async function look<T>(key: string, initial: () => T): Promise<T> {
  const store = smallStore("signup");
  if (seeded.has(key)) {
    const found = await store.read<T>(key);
    if (found) return found.data;
  }
  const found = await ensure(store, key, initial());
  seeded.add(key);
  return found.data;
}

// Reads a document, lets `edit` change it, and writes it back only if nobody
// else wrote it in between; otherwise reads it again and retries.
async function change<T, R>(key: string, initial: () => T, edit: (doc: T) => { result: R; write: boolean }): Promise<R> {
  const store = smallStore("signup");
  for (let attempt = 0; attempt < 6; attempt++) {
    const found = await ensure(store, key, initial());
    seeded.add(key);
    const { result, write } = edit(found.data);
    if (!write) return result;
    if (await store.replace(key, found.data, found.etag)) return result;
  }
  throw new Error("The sign-up store was busy and did not take the change.");
}

// --- People let in through sign-up -------------------------------------------

// The people list while sign-up is on; null while it is off or when the store
// cannot be read, so a failure lets nobody extra in.
async function activePeople(): Promise<People["people"] | null> {
  if (!signupEnabled()) return null;
  try {
    return (await look(PEOPLE, noPeople)).people;
  } catch {
    return null;
  }
}

// The logins let in through sign-up, lower case. Empty while sign-up is off.
// Used for the team rule: whose bases let a teammate in, and whether that
// person (the teammate's anchor) is still allowed.
export async function signupLogins(): Promise<Set<string>> {
  return new Set(Object.keys((await activePeople()) ?? {}));
}

// Checked on every request: the GitHub account, by its numeric id, is on the
// people list. A session that carries no id never matches.
export async function isSignupPerson(id: number | undefined): Promise<boolean> {
  if (!validId(id)) return false;
  const people = await activePeople();
  return !!people && Object.values(people).some((p) => p.githubId === id);
}

// At sign-in: the account is on the people list by id, or its username was
// approved and no account has signed in for it yet, in which case this
// account's id is recorded and only it matches from then on.
export async function admitSignupPerson(account: GitHubAccount): Promise<boolean> {
  if (!validId(account.id) || !(await activePeople())) return false;
  const key = account.login.toLowerCase();
  return change(PEOPLE, noPeople, (doc) => {
    if (Object.values(doc.people).some((p) => p.githubId === account.id)) return { result: true, write: false };
    const person = doc.people[key];
    if (!person || person.githubId !== undefined) return { result: false, write: false };
    person.githubId = account.id;
    person.login = account.login;
    return { result: true, write: true };
  });
}

async function addPerson(person: Person): Promise<boolean> {
  const key = person.login.toLowerCase();
  return change(PEOPLE, noPeople, (doc) => {
    const there = doc.people[key];
    if (there) {
      // Approving a username already on the list, or the same account again.
      if (person.githubId === undefined || there.githubId === person.githubId) return { result: true, write: false };
      if (there.githubId === undefined) {
        there.githubId = person.githubId;
        return { result: true, write: true };
      }
      // Otherwise an invitation was redeemed by a different account that now
      // holds this username: the entry starts afresh for that account.
    } else if (Object.keys(doc.people).length >= MAX_PEOPLE) {
      return { result: false, write: false };
    }
    doc.people[key] = person;
    return { result: true, write: true };
  });
}

// Ends a person's access at once: every request checks this list, and so does
// every request from a teammate anchored to them.
export async function removePerson(login: string): Promise<void> {
  const key = login.toLowerCase();
  await change(PEOPLE, noPeople, (doc) => {
    if (!doc.people[key]) return { result: undefined, write: false };
    delete doc.people[key];
    return { result: undefined, write: true };
  });
}

// The account ids of people let in through sign-up who have signed in. Empty
// while sign-up is off. Used for the team rule: a teammate's anchor is matched
// by its id.
export async function signupIds(): Promise<Set<number>> {
  return new Set(Object.values((await activePeople()) ?? {}).map((p) => p.githubId).filter(validId));
}

// --- The server's fixed list, bound to accounts --------------------------------

// For a fixed-list entry written without an id: the account that first signed
// in with that username, so a stranger who later takes the name does not match.
// Read with sign-up on or off, because the fixed list always applies. An entry
// written with an id in the setting is matched by that id and never by this.
export type FixedBinding = { id: number; at: string };
type FixedIds = { ids: Record<string, FixedBinding> };
const FIXED = "fixed";
const noFixed = (): FixedIds => ({ ids: {} });

// Throws when the store cannot be read; the caller decides what that means.
export async function recordedFixedIds(): Promise<Record<string, FixedBinding>> {
  return (await look(FIXED, noFixed)).ids;
}

// Binds a fixed-list username to one account the first time it is used, and
// says whether a later account is that same one.
export async function bindFixedLogin(login: string, id: number, now = Date.now()): Promise<"bound" | "same" | "differs"> {
  if (!validId(id)) return "differs";
  const key = login.toLowerCase();
  return change(FIXED, noFixed, (doc) => {
    const there = doc.ids[key];
    if (there) return { result: there.id === id ? ("same" as const) : ("differs" as const), write: false };
    doc.ids[key] = { id, at: iso(now) };
    return { result: "bound" as const, write: true };
  });
}

// --- Invitation links ----------------------------------------------------------

const CODE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function statusOf(item: InvitationRecord, now = Date.now()): InvitationStatus {
  if (item.usedAt) return "used";
  if (item.revokedAt) return "revoked";
  if (Date.parse(item.expiresAt) <= now) return "expired";
  return "open";
}

export class SignupError extends Error {
  constructor(readonly code: "bad-days" | "too-many-invitations" | "list-full" | "gone") {
    super(code);
  }
}

// Makes an invitation link's code and keeps only its hash. The code is returned
// once, to be shown once; nothing can show it again.
export async function createInvitation(options: {
  days: number;
  note: string;
  by: string;
  now?: number;
}): Promise<{ id: string; code: string; expiresAt: string }> {
  const now = options.now ?? Date.now();
  if (!(INVITATION_DAYS as readonly number[]).includes(options.days)) throw new SignupError("bad-days");
  const code = randomBytes(32).toString("base64url");
  const item: InvitationRecord = {
    id: newId(),
    hash: hashCode(code),
    note: options.note.replace(/\s+/g, " ").trim().slice(0, NOTE_LIMIT),
    by: options.by,
    createdAt: iso(now),
    expiresAt: iso(now + options.days * DAY),
  };
  await change(INVITATIONS, noInvitations, (doc) => {
    // Closed invitations are kept a month for the admin page, then dropped.
    doc.items = doc.items.filter(
      (i) => statusOf(i, now) === "open" || now - Date.parse(i.usedAt ?? i.revokedAt ?? i.expiresAt) < KEEP_CLOSED_INVITATIONS_MS,
    );
    if (doc.items.filter((i) => statusOf(i, now) === "open").length >= MAX_OPEN_INVITATIONS) {
      throw new SignupError("too-many-invitations");
    }
    doc.items.push(item);
    return { result: undefined, write: true };
  });
  return { id: item.id, code, expiresAt: item.expiresAt };
}

export async function revokeInvitation(id: string, now = Date.now()): Promise<void> {
  await change(INVITATIONS, noInvitations, (doc) => {
    const item = doc.items.find((i) => i.id === id);
    if (!item || statusOf(item, now) !== "open") return { result: undefined, write: false };
    item.revokedAt = iso(now);
    return { result: undefined, write: true };
  });
}

// Whether a link's code would be accepted now. Checked before sending the
// person to GitHub, so a dead link says so straight away; the real test is the
// redemption after sign-in.
export async function invitationUsable(code: string, now = Date.now()): Promise<boolean> {
  if (!signupEnabled() || !CODE_SHAPE.test(code)) return false;
  const hash = hashCode(code);
  const doc = await look(INVITATIONS, noInvitations);
  const item = doc.items.find((i) => sameHash(i.hash, hash));
  return !!item && statusOf(item, now) === "open";
}

// Uses an invitation for the GitHub account that just signed in: marks it used
// (only one of any number of tries at once can), adds the account to the
// people list by its id, then notes on the invitation that it was added. A
// failure between the first two steps leaves the link used with nobody added,
// which lets nobody in and shows on the admin page so a new link can be made.
// False when sign-up is off or the link is unknown, used, revoked or expired.
export async function redeemInvitation(code: string, account: GitHubAccount, now = Date.now()): Promise<boolean> {
  if (!signupEnabled() || !CODE_SHAPE.test(code) || !validUsername(account.login) || !validId(account.id)) return false;
  const hash = hashCode(code);
  const used = await change<Invitations, InvitationRecord | null>(INVITATIONS, noInvitations, (doc) => {
    const item = doc.items.find((i) => sameHash(i.hash, hash));
    if (!item || statusOf(item, now) !== "open") return { result: null, write: false };
    item.usedAt = iso(now);
    item.usedBy = account.login;
    return { result: { ...item }, write: true };
  });
  if (!used) return false;
  const added = await addPerson({
    login: account.login,
    githubId: account.id,
    addedAt: iso(now),
    via: "invitation",
    by: used.by,
    ...(used.note ? { note: used.note } : {}),
  });
  if (!added) return false;
  await change(INVITATIONS, noInvitations, (doc) => {
    const item = doc.items.find((i) => i.id === used.id);
    if (!item || item.added) return { result: undefined, write: false };
    item.added = true;
    return { result: undefined, write: true };
  });
  return true;
}

// --- Requests for access ------------------------------------------------------

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export type RequestOutcome = "received" | "closed" | "invalid" | "unchecked" | "limited" | "full";

// The connecting address as Netlify itself names it. Any other header can be
// set by the sender, so none is read; with no address the request is refused.
export function clientAddress(header: (name: string) => string | null): string {
  const value = header("x-nf-client-connection-ip")?.trim() ?? "";
  return value.length <= 64 && /^[0-9A-Fa-f:.]+$/.test(value) ? value : "";
}

// What an address counts as: an IPv4 address itself, an IPv6 address by its
// first 64 bits (one household or server usually holds a whole /64).
export function addressBucket(address: string): string {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (!address.includes(":")) return address;
  const [head, tail = ""] = address.toLowerCase().split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const groups = address.includes("::") ? [...front, ...Array(8 - front.length - back.length).fill("0"), ...back] : front;
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":");
}

const dayOf = (now: number) => iso(now).slice(0, 10);

function rateKey(address: string, now: number): string {
  const key = Buffer.from(hkdfSync("sha256", sessionSecret(), "gtm-base-signup", "rate", 32));
  return `rate/${dayOf(now)}/${createHmac("sha256", key).update(addressBucket(address)).digest("hex").slice(0, 32)}`;
}

// Records one request against a rate entry, unless it already holds `perHour`
// in the last hour or `perDay` today.
function countIn(key: string, now: number, perHour: number, perDay: number): Promise<boolean> {
  return change<Rate, boolean>(key, () => ({ times: [] }), (doc) => {
    if (doc.times.length >= perDay || doc.times.filter((t) => now - t < HOUR).length >= perHour) {
      return { result: false, write: false };
    }
    doc.times.push(now);
    return { result: true, write: true };
  });
}

// Deletes rate entries from days before today. Best effort: a failure here
// never stops a request.
async function dropOldRates(now: number): Promise<void> {
  try {
    const store = smallStore("signup");
    const today = dayOf(now);
    const old = (await store.keys("rate/")).filter((key) => key.slice(5, 15) < today);
    await Promise.all(old.map((key) => store.remove(key)));
  } catch {
    // Left for the next request to try.
  }
}

const fresh = (r: AccessRequest, now: number) => now - Date.parse(r.at) < REQUEST_DAYS * DAY;

export async function submitRequest(options: {
  login: string;
  email: string;
  about: string;
  address: string;
  trap?: string;
  now?: number;
}): Promise<RequestOutcome> {
  if (!signupEnabled()) return "closed";
  const now = options.now ?? Date.now();
  const login = options.login.trim().replace(/^@/, "");
  const email = options.email.trim();
  const about = options.about.replace(/\s+/g, " ").trim();
  // A field people never see: whatever fills it is a script, told nothing.
  if (options.trap) return "received";
  if (!validUsername(login) || email.length > EMAIL_LIMIT || !EMAIL.test(email) || about.length > ABOUT_LIMIT) {
    return "invalid";
  }
  if (!options.address) return "unchecked";
  // A full queue refuses before anything is counted or written.
  if ((await look(REQUESTS, noRequests)).items.filter((r) => fresh(r, now)).length >= MAX_REQUESTS) return "full";
  await dropOldRates(now);
  if (!(await countIn(rateKey(options.address, now), now, RATE_PER_HOUR, RATE_PER_DAY))) return "limited";
  if (!(await countIn(`rate/${dayOf(now)}/everyone`, now, EVERYONE_PER_HOUR, Infinity))) return "limited";
  return change<Requests, RequestOutcome>(REQUESTS, noRequests, (doc) => {
    // Requests nobody decided on are deleted after 90 days.
    const before = doc.items.length;
    doc.items = doc.items.filter((r) => fresh(r, now));
    const pruned = doc.items.length !== before;
    // One request per login. The answer is the same whether or not one was
    // already there, so the form says nothing about who has asked.
    if (doc.items.some((r) => r.login.toLowerCase() === login.toLowerCase())) return { result: "received", write: pruned };
    if (doc.items.length >= MAX_REQUESTS) return { result: "full", write: pruned };
    doc.items.push({ id: newId(), login, email, about, at: iso(now) });
    return { result: "received", write: true };
  });
}

async function takeRequest(id: string): Promise<AccessRequest | null> {
  return change<Requests, AccessRequest | null>(REQUESTS, noRequests, (doc) => {
    const found = doc.items.find((r) => r.id === id);
    if (!found) return { result: null, write: false };
    doc.items = doc.items.filter((r) => r.id !== id);
    return { result: found, write: true };
  });
}

// Approving adds the username to the people list, keeping the email so Brandon
// can write to them, and removes the request. The first account to sign in
// under that username afterwards is recorded by its id (`admitSignupPerson`).
export async function approveRequest(id: string, by: string, now = Date.now()): Promise<void> {
  const request = (await look(REQUESTS, noRequests)).items.find((r) => r.id === id && fresh(r, now));
  if (!request) throw new SignupError("gone");
  const added = await addPerson({
    login: request.login,
    addedAt: iso(now),
    via: "request",
    by,
    email: request.email,
    ...(request.about ? { note: request.about } : {}),
  });
  if (!added) throw new SignupError("list-full");
  await takeRequest(id);
}

// Declining deletes the request and everything it held.
export async function declineRequest(id: string): Promise<void> {
  if (!(await takeRequest(id))) throw new SignupError("gone");
}

// --- The admin page ------------------------------------------------------------

// Everything the admin page shows, read whether or not sign-up is switched on.
export async function adminLists(now = Date.now()) {
  const [people, invitations, requests] = await Promise.all([
    look(PEOPLE, noPeople),
    look(INVITATIONS, noInvitations),
    look(REQUESTS, noRequests),
  ]);
  return {
    people: Object.values(people.people).sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
    invitations: invitations.items
      // The hash never leaves this module.
      .map((item) => ({
        id: item.id,
        note: item.note,
        by: item.by,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
        usedAt: item.usedAt,
        usedBy: item.usedBy,
        revokedAt: item.revokedAt,
        status: statusOf(item, now),
        // Used, and nobody was added: a sign-in that failed partway, so the
        // person needs a new link.
        burned: !!item.usedAt && !item.added,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    requests: requests.items.filter((r) => fresh(r, now)).sort((a, b) => a.at.localeCompare(b.at)),
  };
}
