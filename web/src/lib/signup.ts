import "server-only";
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { sessionSecret, signupEnabled } from "./config";
import { ensure, smallStore } from "./connector/store";
import { validUsername } from "./team";

// Invite-only sign-up, kept in the "signup" Netlify Blobs store as three small
// documents, each changed only when it is still the version just read, so two
// changes at once can never both land on the same version:
//
// - "people": who was let in through sign-up, beside the server's fixed list.
// - "invitations": invitation links Brandon made. Only a SHA-256 hash of each
//   link's code is kept; the code itself is shown once, when the link is made.
// - "requests": requests for access from the signed-out home page, until
//   Brandon approves or declines them. Declining deletes the request.
//
// Plus one "rate/<keyed hash>" entry per network address that sent a request,
// holding only the times of its recent requests.
//
// While SIGNUP_ENABLED is off, invitations and requests are refused and the
// people list is not read at all, so only the fixed list gets in.

export const INVITATION_DAYS = [1, 3, 7, 14] as const;
export const NOTE_LIMIT = 80;
export const ABOUT_LIMIT = 280;
export const EMAIL_LIMIT = 254;
const MAX_PEOPLE = 500;
const MAX_OPEN_INVITATIONS = 100;
const MAX_REQUESTS = 200;
const KEEP_CLOSED_INVITATIONS_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_PER_HOUR = 3;
const RATE_PER_DAY = 6;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type Person = {
  login: string;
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

// The logins let in through sign-up, lower case. Empty while sign-up is off,
// and empty when the store cannot be read, so a failure lets nobody extra in.
export async function signupLogins(): Promise<Set<string>> {
  if (!signupEnabled()) return new Set();
  try {
    return new Set(Object.keys((await look(PEOPLE, noPeople)).people));
  } catch {
    return new Set();
  }
}

export async function onSignupList(login: string): Promise<boolean> {
  return (await signupLogins()).has(login.toLowerCase());
}

async function addPerson(person: Person): Promise<boolean> {
  const key = person.login.toLowerCase();
  return change(PEOPLE, noPeople, (doc) => {
    if (doc.people[key]) return { result: true, write: false };
    if (Object.keys(doc.people).length >= MAX_PEOPLE) return { result: false, write: false };
    doc.people[key] = person;
    return { result: true, write: true };
  });
}

// Ends a person's access at once: every request checks this list.
export async function removePerson(login: string): Promise<void> {
  const key = login.toLowerCase();
  await change(PEOPLE, noPeople, (doc) => {
    if (!doc.people[key]) return { result: undefined, write: false };
    delete doc.people[key];
    return { result: undefined, write: true };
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

// Uses an invitation for the GitHub login that just signed in: marks it used
// (only one of any number of tries at once can) and adds the login to the
// people list. False when sign-up is off or the link is unknown, used,
// revoked or expired.
export async function redeemInvitation(code: string, login: string, now = Date.now()): Promise<boolean> {
  if (!signupEnabled() || !CODE_SHAPE.test(code) || !validUsername(login)) return false;
  const hash = hashCode(code);
  const used = await change<Invitations, InvitationRecord | null>(INVITATIONS, noInvitations, (doc) => {
    const item = doc.items.find((i) => sameHash(i.hash, hash));
    if (!item || statusOf(item, now) !== "open") return { result: null, write: false };
    item.usedAt = iso(now);
    item.usedBy = login;
    return { result: { ...item }, write: true };
  });
  if (!used) return false;
  return addPerson({ login, addedAt: iso(now), via: "invitation", by: used.by, ...(used.note ? { note: used.note } : {}) });
}

// --- Requests for access ------------------------------------------------------

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export type RequestOutcome = "received" | "closed" | "invalid" | "limited" | "full";

function rateKey(address: string): string {
  const key = Buffer.from(hkdfSync("sha256", sessionSecret(), "gtm-base-signup", "rate", 32));
  return `rate/${createHmac("sha256", key).update(address).digest("hex").slice(0, 32)}`;
}

// Counts this request against its network address: a few an hour and a few
// more a day. Only a keyed hash of the address and the times are kept.
async function withinRate(address: string, now: number): Promise<boolean> {
  return change<Rate, boolean>(rateKey(address || "unknown"), () => ({ times: [] }), (doc) => {
    doc.times = doc.times.filter((t) => now - t < DAY);
    if (doc.times.length >= RATE_PER_DAY || doc.times.filter((t) => now - t < HOUR).length >= RATE_PER_HOUR) {
      return { result: false, write: false };
    }
    doc.times.push(now);
    return { result: true, write: true };
  });
}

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
  if (!(await withinRate(options.address, now))) return "limited";
  return change<Requests, RequestOutcome>(REQUESTS, noRequests, (doc) => {
    // One request per login. The answer is the same whether or not one was
    // already there, so the form says nothing about who has asked.
    if (doc.items.some((r) => r.login.toLowerCase() === login.toLowerCase())) return { result: "received", write: false };
    if (doc.items.length >= MAX_REQUESTS) return { result: "full", write: false };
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

// Approving adds the login to the people list, keeping the email so Brandon
// can write to them, and removes the request.
export async function approveRequest(id: string, by: string, now = Date.now()): Promise<void> {
  const request = (await look(REQUESTS, noRequests)).items.find((r) => r.id === id);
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
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    requests: [...requests.items].sort((a, b) => a.at.localeCompare(b.at)),
  };
}
