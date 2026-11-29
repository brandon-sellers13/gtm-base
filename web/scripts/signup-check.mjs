// Holds invite-only sign-up to its rules: an invitation works once, ends when
// it expires or is withdrawn, and is kept only as a hash; a request for access
// is limited and deleted when declined; removing someone ends their access at
// once; and with SIGNUP_ENABLED off nothing from sign-up lets anybody in. The
// real modules run against the in-memory stand-in for the Netlify Blobs store,
// with GitHub stubbed to answer that the person reaches no base.
//
// Run from web/ (the condition lets the server-only modules load outside Next):
//
//   npx tsx --conditions=react-server scripts/signup-check.mjs

import { createHash, randomBytes } from "node:crypto";

process.env.SESSION_SECRET = randomBytes(32).toString("base64");
process.env.ALLOWED_GITHUB_LOGINS = "boss";
delete process.env.SIGNUP_ENABLED;
delete process.env.NETLIFY;
delete process.env.SITE_ID;
globalThis.fetch = async (url) => {
  const path = new URL(String(url)).pathname;
  if (path === "/user/installations") return Response.json({ installations: [] });
  return new Response("", { status: 404 });
};

const signup = await import("../src/lib/signup.ts");
const { signInDecision, stillAllowed, isAdmin } = await import("../src/lib/access.ts");

// A GitHub account for a username: the same id for the same name, whatever its case.
const ids = new Map();
const acct = (login) => {
  const key = login.toLowerCase();
  if (!ids.has(key)) ids.set(key, ids.size + 1000);
  return { login, id: ids.get(key) };
};

let failed = 0;
let checks = 0;
function check(name, ok) {
  checks++;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
}
const on = () => (process.env.SIGNUP_ENABLED = "1");
const off = () => delete process.env.SIGNUP_ENABLED;
const everything = () => JSON.stringify([...globalThis.__gtmbSmallStore.entries()]);
const invite = (extra = {}) => signup.createInvitation({ days: 7, note: "for a test", by: "boss", ...extra });
const DAY = 24 * 60 * 60 * 1000;

// --- With the switch off ------------------------------------------------------

off();
{
  const { code } = await invite();
  check("off: an admin can still make an invitation", typeof code === "string" && code.length === 43);
  check("off: the invitation link is refused", !(await signup.invitationUsable(code)));
  check("off: redeeming it is refused", !(await signup.redeemInvitation(code, acct("early-bird"))));
  const decision = await signInDecision("t", acct("early-bird"), code);
  check("off: signing in with the invitation does not let the person in", !decision.allowed);
  on();
  check("off: the refused tries did not use the invitation up", await signup.invitationUsable(code));
  off();
  check("off: a request for access is refused", (await signup.submitRequest({ login: "asker", email: "a@b.co", about: "", address: "1.1.1.1" })) === "closed");
  check("off: the refused request was not stored", !everything().includes("a@b.co"));
  check("off: the fixed list still gets in", (await signInDecision("t", acct("Boss"))).allowed && (await stillAllowed(acct("boss"))));
}

// Someone let in while the switch was on is shut out the moment it goes off.
on();
{
  const { code } = await invite();
  check("on: an invitation lets a new person in", (await signInDecision("t", acct("Joiner"), code)).allowed);
  check("on: the person stays in on later requests", await stillAllowed(acct("joiner")));
  off();
  check("off: the person let in through sign-up is shut out at once", !(await stillAllowed(acct("joiner"))));
  check("off: and cannot sign in again", !(await signInDecision("t", acct("joiner"))).allowed);
  on();
  check("on again: the person is back in", await stillAllowed(acct("joiner")));
}

// --- Invitations (switch on) --------------------------------------------------

{
  const { code } = await invite();
  const stored = everything();
  check("hash only: the code is nowhere in the store", !stored.includes(code));
  check("hash only: its SHA-256 hash is", stored.includes(createHash("sha256").update(code).digest("hex")));
  const lists = await signup.adminLists();
  check("hash only: the admin page's lists carry no hash", !JSON.stringify(lists).includes("hash"));

  check("single use: the first sign-in uses it", await signup.redeemInvitation(code, acct("first-person")));
  check("single use: a second sign-in is refused", !(await signup.redeemInvitation(code, acct("second-person"))));
  check("single use: the page refuses it before GitHub too", !(await signup.invitationUsable(code)));
  check("single use: the second person is not let in", !(await signInDecision("t", acct("second-person"), code)).allowed);
  check("single use: the first person is", await stillAllowed(acct("first-person")));
}
{
  const { code } = await invite();
  const tries = await Promise.all(["a1", "a2", "a3", "a4", "a5", "a6"].map((login) => signup.redeemInvitation(code, acct(login))));
  check("single use: six sign-ins at once, exactly one wins", tries.filter(Boolean).length === 1);
}
{
  const made = Date.now();
  const { code } = await invite({ days: 1, now: made });
  check("expiry: refused just after the day ends", !(await signup.redeemInvitation(code, acct("late"), made + DAY + 1)));
  check("expiry: still works just before it ends", await signup.redeemInvitation(code, acct("on-time"), made + DAY - 1000));
  let refused = false;
  try {
    await invite({ days: 365 });
  } catch (error) {
    refused = error.code === "bad-days";
  }
  check("expiry: a length outside the offered choices is refused", refused);
}
{
  const { id, code } = await invite();
  await signup.revokeInvitation(id);
  check("revocation: a withdrawn link is refused", !(await signup.invitationUsable(code)));
  check("revocation: and cannot be redeemed", !(await signup.redeemInvitation(code, acct("too-late"))));
  const listed = (await signup.adminLists()).invitations.find((i) => i.id === id);
  check("revocation: the admin page shows it withdrawn", listed?.status === "revoked");
}
check("a made-up code is refused", !(await signup.redeemInvitation(randomBytes(32).toString("base64url"), acct("guesser"))));
check("a malformed code is refused", !(await signup.redeemInvitation("short", acct("guesser"))));

// --- Removing someone ---------------------------------------------------------

{
  const { code } = await invite();
  const decision = await signInDecision("t", acct("Leaver"), code);
  check("removal: let in by invitation, marked as invited", decision.allowed && decision.invited === true);
  await signup.removePerson("LEAVER");
  check("removal: access ends at once", !(await stillAllowed(acct("leaver"))));
  check("removal: someone let in through sign-up is never an admin", !(await isAdmin(acct("first-person"))) && (await isAdmin(acct("boss"))));
  check("removal: a teammate is never an admin", !(await isAdmin({ ...acct("boss"), team: true })));
}

// --- Requests for access ------------------------------------------------------

{
  const ask = (fields) => signup.submitRequest({ login: "asker", email: "asker@team.co", about: "We are four people.", address: "9.9.9.9", ...fields });
  check("request: a good one is received", (await ask({})) === "received");
  check("request: the same login again changes nothing", (await ask({ email: "other@evil.co", address: "8.8.8.8" })) === "received" && !everything().includes("other@evil.co"));
  check("request: a bad email is refused", (await ask({ login: "x1", email: "nope", address: "7.7.7.1" })) === "invalid");
  check("request: a bad username is refused", (await ask({ login: "-bad-", address: "7.7.7.2" })) === "invalid");
  check("request: a sentence over 280 characters is refused", (await ask({ login: "x2", about: "a".repeat(281), address: "7.7.7.3" })) === "invalid");
  check("request: the hidden field filled in is told it worked but kept nothing", (await ask({ login: "bot", email: "bot@bot.co", trap: "http://spam", address: "7.7.7.4" })) === "received" && !everything().includes("bot@bot.co"));
  const fromOne = [];
  for (const login of ["r1", "r2", "r3", "r4"]) fromOne.push(await ask({ login, email: `${login}@x.co`, address: "5.5.5.5" }));
  check("request: a fourth from one address within the hour is limited", fromOne.join() === "received,received,received,limited");
  check("request: the address itself is never stored", !everything().includes("5.5.5.5"));

  const lists = await signup.adminLists();
  const asker = lists.requests.find((r) => r.login === "asker");
  await signup.approveRequest(asker.id, "boss");
  check("request: approving lets that login in at its first sign-in", (await signInDecision("t", acct("asker"))).allowed && (await stillAllowed(acct("asker"))));
  const person = (await signup.adminLists()).people.find((p) => p.login === "asker");
  check("request: approving keeps the email and removes the request", person?.email === "asker@team.co" && !(await signup.adminLists()).requests.some((r) => r.login === "asker"));

  const r1 = (await signup.adminLists()).requests.find((r) => r.login === "r1");
  await signup.declineRequest(r1.id);
  check("request: declining deletes it and its email", !everything().includes("r1@x.co") && !(await stillAllowed(acct("r1"))));
  let gone = false;
  try {
    await signup.declineRequest(r1.id);
  } catch (error) {
    gone = error.code === "gone";
  }
  check("request: deciding twice says it is gone", gone);
}

// --- The fixed list, matched by GitHub's account id ------------------------------
//
// A username on ALLOWED_GITHUB_LOGINS can be given up and taken by a stranger.
// An entry written as login:id matches only that account. An entry written as
// a login alone is tied to the account that first signs in with it.

{
  const as = (login, id, extra = {}) => ({ login, id, ...extra });
  const tiedTo = async (login) => (await signup.recordedFixedIds())[login]?.id;
  // The record of tied accounts, made unreadable for a moment.
  const store = globalThis.__gtmbSmallStore;
  const breakTheRecord = () => {
    const get = store.get.bind(store);
    const has = store.has.bind(store);
    store.get = (key) => {
      if (String(key).startsWith("signup/fixed")) throw new Error("the store is down");
      return get(key);
    };
    store.has = (key) => {
      if (String(key).startsWith("signup/fixed")) throw new Error("the store is down");
      return has(key);
    };
    return () => {
      delete store.get;
      delete store.has;
    };
  };

  off();
  process.env.ALLOWED_GITHUB_LOGINS = "boss,owner-a,owner-b:4242,bad:abc,x:1:2,zero:0";

  // The move from today's plain logins: a session that signed in before ids
  // were checked stays in, and its account becomes the one the login is tied to.
  check("fixed id: a session from before ids were checked stays in", await stillAllowed(as("owner-a", 7001)));
  check("fixed id: and the login is now tied to that session's account", (await tiedTo("owner-a")) === 7001);
  check("fixed id: a session carrying no id at all stays in for a plain entry, as before", await stillAllowed({ login: "owner-a" }));
  check("fixed id: the same account signs in again, whatever the case of its name", (await signInDecision("t", as("Owner-A", 7001))).allowed);

  // A stranger who takes the username later.
  check("fixed id: a stranger who took the username cannot sign in", !(await signInDecision("t", as("owner-a", 7002))).allowed);
  check("fixed id: nor use a session made for that username", !(await stillAllowed(as("owner-a", 7002))));
  check("fixed id: nor open the admin page", !(await isAdmin(as("owner-a", 7002))) && (await isAdmin(as("owner-a", 7001))));

  // An entry with its id in the setting.
  check("fixed id: an entry written with an id lets in only that account", (await signInDecision("t", as("owner-b", 4242))).allowed && !(await signInDecision("t", as("owner-b", 4243))).allowed);
  check("fixed id: and checks it on every request", (await stillAllowed(as("owner-b", 4242))) && !(await stillAllowed(as("owner-b", 4243))));
  check("fixed id: a session with no id is asked to sign in again for such an entry", !(await stillAllowed({ login: "owner-b" })));
  check("fixed id: an entry with an id is never written to the record", (await tiedTo("owner-b")) === undefined);

  // Entries that are not a username, or a username and a whole number.
  check("fixed id: malformed entries are left out", !(await signInDecision("t", as("bad", 1))).allowed && !(await signInDecision("t", as("x", 1))).allowed && !(await signInDecision("t", as("zero", 1))).allowed);

  // Writing the id in later keeps everyone already signed in, if it is theirs.
  process.env.ALLOWED_GITHUB_LOGINS = "boss,owner-a:7001,owner-b:4242";
  check("fixed id: writing the tied account's id into the setting keeps the session", await stillAllowed(as("owner-a", 7001)));
  process.env.ALLOWED_GITHUB_LOGINS = "boss,owner-a:7009,owner-b:4242";
  check("fixed id: an id in the setting wins over the record", !(await stillAllowed(as("owner-a", 7001))) && (await stillAllowed(as("owner-a", 7009))));

  // When the record cannot be read.
  process.env.ALLOWED_GITHUB_LOGINS = "boss,owner-a,owner-b:4242,owner-c";
  const mend = breakTheRecord();
  check("fixed id, store down: a plain entry nobody has signed in with lets nobody in", !(await signInDecision("t", as("owner-c", 8001))).allowed);
  check("fixed id, store down: a session already checked stays in", await stillAllowed(as("owner-a", 7001)));
  check("fixed id, store down: an entry with its id in the setting still works", (await signInDecision("t", as("owner-b", 4242))).allowed);
  mend();
  check("fixed id: the refused sign-in tied nobody", (await tiedTo("owner-c")) === undefined);

  // The fixed list applies with sign-up on or off.
  on();
  check("fixed id: with sign-up on, the stranger is still refused", !(await signInDecision("t", as("owner-a", 7002))).allowed);
  off();
  process.env.ALLOWED_GITHUB_LOGINS = "boss";
}

console.log(`\n${checks - failed} of ${checks} checks passed.`);
process.exit(failed ? 1 : 0);
