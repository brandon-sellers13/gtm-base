// Holds the fixes from sign-up's one-pass security review (2026-11-28):
//
// 1. A teammate's access rests on the allowed person whose base let them in
//    (the anchor), checked on every request: removing that person, or
//    switching sign-up off, ends it. A teammate with no anchor is refused.
// 2. Requests for access: only Netlify's own address header counts, IPv6
//    addresses count by their first 64 bits, there is a cap across everyone,
//    rate entries are kept by day and old days deleted, and nothing is
//    counted once the queue is full.
// 3. People let in through sign-up are matched by GitHub's numeric account id,
//    so a username someone gave up does not carry their access to a stranger.
// 5. Requests nobody decided are deleted after 90 days.
// 6. The admin page says when an invitation was used up but nobody was added.
//
// (4, the invitation cookie and the Origin check, is checked against a running
// site by scripts/signup-site-check.mjs.)
//
// The real modules run against the in-memory stand-in for the Netlify Blobs
// store, with GitHub stubbed. Run from web/:
//
//   npx tsx --conditions=react-server scripts/signup-review-check.mjs

import { randomBytes, randomUUID } from "node:crypto";

process.env.SESSION_SECRET = randomBytes(32).toString("base64");
process.env.ALLOWED_GITHUB_LOGINS = "boss";
delete process.env.NETLIFY;
delete process.env.SITE_ID;

// GitHub, stubbed: `bases` names the accounts whose base the signed-in person
// reaches, and `accountIds` gives each account's numeric id (a stranger who
// takes a username gets a different one).
let bases = [];
const accountIds = { joiner: 11, boss: 1 };
globalThis.fetch = async (url) => {
  const path = new URL(String(url)).pathname;
  if (path === "/user/installations") {
    return Response.json({ installations: bases.map((login, i) => ({ id: i + 1, account: { login, id: accountIds[login] ?? 900 + i, type: "User", avatar_url: "" }, repository_selection: "all" })) });
  }
  const repos = path.match(/^\/user\/installations\/(\d+)\/repositories$/);
  if (repos) {
    const login = bases[Number(repos[1]) - 1];
    return Response.json({ repositories: [{ name: "base", owner: { login }, private: true, html_url: "", default_branch: "main" }] });
  }
  if (/^\/repos\/[^/]+\/base\/contents\/context\/map\.md$/.test(path)) return Response.json({ content: "" });
  return new Response("", { status: 404 });
};

const signup = await import("../src/lib/signup.ts");
const access = await import("../src/lib/access.ts");

let failed = 0;
let checks = 0;
async function check(name, test) {
  checks++;
  let ok = false;
  let why = "";
  try {
    ok = !!(await test());
  } catch (error) {
    why = ` (threw: ${String(error?.message ?? error).split("\n")[0].slice(0, 120)})`;
  }
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : why}`);
}
const on = () => (process.env.SIGNUP_ENABLED = "1");
const off = () => delete process.env.SIGNUP_ENABLED;
const memory = () => globalThis.__gtmbSmallStore;
const editDoc = (key, edit) => {
  const entry = memory().get(`signup/${key}`);
  edit(entry.data);
  entry.etag = randomUUID();
};
const rateKeys = () => [...memory().keys()].filter((k) => k.startsWith("signup/rate/"));
const stored = () => JSON.stringify([...memory().entries()]);
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const invite = () => signup.createInvitation({ days: 7, note: "", by: "boss" });

on();

// --- 1. Teammates rest on their anchor ----------------------------------------

{
  const { code } = await invite();
  await signup.redeemInvitation(code, { login: "joiner", id: 11 });
  bases = ["joiner"];
  await check("anchor: a teammate on an invited person's base is let in, anchored to that person", async () => {
    const d = await access.signInDecision("t", { login: "mate", id: 12 });
    return d.allowed && d.team && d.anchor === "joiner" && d.anchorId === 11;
  });
  bases = ["boss"];
  await check("anchor: a teammate on a fixed-list person's base is anchored to them", async () => {
    const d = await access.signInDecision("t", { login: "mate2", id: 13 });
    return d.allowed && d.team && d.anchor === "boss" && d.anchorId === 1;
  });
  bases = [];
  await check("anchor: stays in while the anchor is allowed", () => access.stillAllowed({ login: "mate", id: 12, team: true, anchor: "joiner", anchorId: 11 }));
  await check("anchor: a teammate with no anchor is refused", async () => !(await access.stillAllowed({ login: "mate", id: 12, team: true })));
  await check("anchor: a teammate whose anchor was never allowed is refused", async () => !(await access.stillAllowed({ login: "mate", id: 12, team: true, anchor: "stranger" })));
  off();
  await check("anchor: switching sign-up off ends a teammate anchored to an invited person", async () => !(await access.stillAllowed({ login: "mate", id: 12, team: true, anchor: "joiner", anchorId: 11 })));
  await check("anchor: but not one anchored to the fixed list", () => access.stillAllowed({ login: "mate2", id: 13, team: true, anchor: "boss", anchorId: 1 }));
  on();
  await signup.removePerson("joiner");
  await check("anchor: removing the anchor ends the teammate's access at once", async () => !(await access.stillAllowed({ login: "mate", id: 12, team: true, anchor: "joiner", anchorId: 11 })));
}

// --- 7. A teammate's anchor is matched by its account id -----------------------

{
  // boss was tied to account 1 when the teammate above reached boss's base.
  bases = ["boss"];
  accountIds.boss = 666; // a stranger who now holds the username, with bases of their own
  await check("anchor id: a base on a stranger's account that took an allowed username lets nobody in", async () => {
    const d = await access.signInDecision("t", { login: "mark", id: 14 });
    return !d.allowed;
  });
  await check("anchor id: a teammate anchored to the stranger's id is refused", async () => !(await access.stillAllowed({ login: "mark", id: 14, team: true, anchor: "boss", anchorId: 666 })));
  await check("anchor id: one anchored to the real account stays in", () => access.stillAllowed({ login: "mate2", id: 13, team: true, anchor: "boss", anchorId: 1 }));
  await check("anchor id: one signed in before anchors carried an id is still read by name", () => access.stillAllowed({ login: "mate2", id: 13, team: true, anchor: "boss" }));
  accountIds.boss = 1;

  // An organization on the fixed list never signs in: it is tied to its
  // account the first time a teammate reaches one of its bases.
  process.env.ALLOWED_GITHUB_LOGINS = "boss,acme-org";
  accountIds["acme-org"] = 500;
  bases = ["acme-org"];
  await check("anchor id: an organization on the list is tied to its account at the first teammate", async () => {
    const d = await access.signInDecision("t", { login: "orgmate", id: 15 });
    return d.allowed && d.team && d.anchorId === 500 && (await signup.recordedFixedIds())["acme-org"]?.id === 500;
  });
  accountIds["acme-org"] = 501;
  await check("anchor id: and a different account that later takes that name lets nobody in", async () => !(await access.signInDecision("t", { login: "orgmate2", id: 16 })).allowed);
  accountIds["acme-org"] = 500;
  process.env.ALLOWED_GITHUB_LOGINS = "boss";
  bases = [];
}

// --- 3. GitHub's account id, not the username ----------------------------------

{
  const { code } = await invite();
  await check("id: an invitation is redeemed for an account id", () => signup.redeemInvitation(code, { login: "IdPerson", id: 101 }));
  await check("id: that account stays in", () => access.stillAllowed({ login: "idperson", id: 101 }));
  await check("id: another account that takes the same username is refused on every request", async () => !(await access.stillAllowed({ login: "idperson", id: 202 })));
  await check("id: and cannot sign in", async () => !(await access.signInDecision("t", { login: "idperson", id: 202 })).allowed);
  await check("id: the same account under a new username keeps its access", () => access.stillAllowed({ login: "renamed-person", id: 101 }));

  await signup.submitRequest({ login: "approved-one", email: "a1@team.co", about: "", address: "20.0.0.1" });
  const request = (await signup.adminLists()).requests.find((r) => r.login === "approved-one");
  await signup.approveRequest(request.id, "boss");
  await check("id: the first sign-in after an approval records the account id", async () => (await access.signInDecision("t", { login: "approved-one", id: 303 })).allowed);
  await check("id: a later account with that username is refused", async () => !(await access.signInDecision("t", { login: "approved-one", id: 404 })).allowed);
  await check("id: the first account stays in", () => access.stillAllowed({ login: "approved-one", id: 303 }));
  await check("id: a session that carries no account id is refused for a sign-up person", async () => !(await access.stillAllowed({ login: "approved-one" })));
}

// --- 2. Requests for access ---------------------------------------------------

await check("address: only Netlify's own header is read", () => {
  const read = (values) => signup.clientAddress((name) => values[name] ?? null);
  return read({ "x-forwarded-for": "1.2.3.4" }) === "" && read({ "x-nf-client-connection-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" }) === "1.2.3.4";
});
await check("address: a request with no address is refused, not counted under a shared one", async () =>
  (await signup.submitRequest({ login: "no-address", email: "n@x.co", about: "", address: "" })) === "unchecked" && !stored().includes("n@x.co"),
);
{
  const now = Date.now() + 10 * DAY;
  const outcomes = [];
  const v6 = ["2001:db8:1:2::1", "2001:db8:1:2:ffff::9", "2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::77"];
  for (const [i, address] of v6.entries()) outcomes.push(await signup.submitRequest({ login: `six${i}`, email: `six${i}@x.co`, about: "", address, now: now + i }));
  await check("address: IPv6 addresses in one /64 count as one address", () => outcomes.join() === "received,received,received,limited");
}
{
  const now = Date.now() + 20 * DAY;
  const outcomes = [];
  for (let i = 0; i < 21; i++) outcomes.push(await signup.submitRequest({ login: `crowd${i}`, email: `crowd${i}@x.co`, about: "", address: `10.1.${i}.1`, now: now + i }));
  await check("cap: new requests across everyone are capped per hour", () => outcomes.slice(0, 20).every((o) => o === "received") && outcomes[20] === "limited");
  const later = await signup.submitRequest({ login: "crowd-late", email: "late@x.co", about: "", address: "10.2.0.1", now: now + HOUR + 1000 });
  await check("cap: and open again the next hour", () => later === "received");
}
{
  const first = Date.now() + 30 * DAY;
  await signup.submitRequest({ login: "day-one", email: "d1@x.co", about: "", address: "30.0.0.1", now: first });
  await signup.submitRequest({ login: "day-three", email: "d3@x.co", about: "", address: "30.0.0.2", now: first + 2 * DAY });
  const today = new Date(first + 2 * DAY).toISOString().slice(0, 10);
  await check("rate: entries are kept under their day, and older days are deleted", () => {
    const keys = rateKeys();
    return keys.length > 0 && keys.every((k) => k.startsWith(`signup/rate/${today}/`));
  });
}

// --- 5. Undecided requests expire ---------------------------------------------

{
  const now = Date.now() + 40 * DAY;
  await signup.submitRequest({ login: "old-asker", email: "old@x.co", about: "", address: "40.0.0.1", now: now - 91 * DAY });
  await check("expiry: a request undecided for 90 days is no longer listed", async () => !(await signup.adminLists(now)).requests.some((r) => r.login === "old-asker"));
  await signup.submitRequest({ login: "new-asker", email: "new@x.co", about: "", address: "40.0.0.2", now });
  await check("expiry: and is deleted, with its email, at the next write", () => !stored().includes("old@x.co"));
}

// --- 2, continued. A full queue counts nothing ---------------------------------

{
  editDoc("requests", (doc) => {
    while (doc.items.length < 200) doc.items.push({ id: randomUUID(), login: `filler${doc.items.length}`, email: "f@x.co", about: "", at: new Date().toISOString() });
  });
  const before = rateKeys().length;
  const outcome = await signup.submitRequest({ login: "one-too-many", email: "late@x.co", about: "", address: "50.0.0.1" });
  await check("full: a full queue refuses without writing a rate entry", () => outcome === "full" && rateKeys().length === before);
}

// --- 6. A used invitation with nobody added ------------------------------------

{
  const fine = await invite();
  await signup.redeemInvitation(fine.code, { login: "fine-person", id: 601 });
  const burned = await invite();
  // What a sign-in that failed between "mark used" and "add the person" leaves.
  editDoc("invitations", (doc) => {
    const item = doc.items.find((i) => i.id === burned.id);
    item.usedAt = new Date().toISOString();
    item.usedBy = "unlucky";
  });
  const lists = await signup.adminLists();
  await check("burned: the admin list says nobody was added for a used-up link", () => lists.invitations.find((i) => i.id === burned.id)?.burned === true);
  await check("burned: and not for one that added its person", () => lists.invitations.find((i) => i.id === fine.id)?.burned === false);
}

console.log(`\n${checks - failed} of ${checks} checks passed.`);
process.exit(failed ? 1 : 0);
