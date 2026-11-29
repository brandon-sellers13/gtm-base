// Checks sign-up on a running site from outside, with SIGNUP_ENABLED off:
//
//   node scripts/signup-site-check.mjs <site address>
//
// - Every return from the web sign-in callback clears the invitation cookie,
//   including the early ones (an expired state, coming back from installing
//   the app).
// - The invitation route refuses a post from another site, or with no Origin.
// - With the switch off, the invitation route and page refuse, and /admin is
//   an ordinary 404 to anyone signed out.

const site = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");

let failed = 0;
let checks = 0;
function check(name, ok) {
  checks++;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}`);
}
const clearsInvite = (r) => /gtmb_invite=;[^,]*Path=\/api\/auth/i.test(r.headers.get("set-cookie") ?? "");
const CODE = "A".repeat(43);

{
  const r = await fetch(`${site}/api/auth/callback?setup_action=install`, { redirect: "manual", headers: { Cookie: `gtmb_invite=${CODE}` } });
  check("coming back from installing the app clears the invitation cookie", r.status >= 300 && r.status < 400 && clearsInvite(r));
  const r2 = await fetch(`${site}/api/auth/callback?code=x&state=y`, { redirect: "manual", headers: { Cookie: `gtmb_invite=${CODE}` } });
  check("a sign-in whose state does not match clears the invitation cookie", r2.status >= 300 && r2.status < 400 && clearsInvite(r2));
}

const post = (origin) =>
  fetch(`${site}/api/signup/invite`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) },
    body: `code=${CODE}`,
  });
{
  check("the invitation route refuses a post from another site", (await post("https://example.com")).status === 403);
  check("the invitation route refuses a post with no Origin", (await post(null)).status === 403);
  const own = await post(site);
  check(
    "switched off, a post from this site is sent to the plain refusal, with no cookie",
    own.status === 303 && (own.headers.get("location") ?? "").endsWith("/?notice=signup-closed") && !(own.headers.get("set-cookie") ?? "").includes("gtmb_invite="),
  );
}
{
  const join = await (await fetch(`${site}/join`)).text();
  check("switched off, the invitation page says sign-up is not open", join.includes("Sign-up for GTM Base is not open yet"));
  const admin = await fetch(`${site}/admin`);
  const html = await admin.text();
  check("signed out, /admin is an ordinary 404 that does not name the page", admin.status === 404 && html.includes("<title>GTM Base</title>"));
}

console.log(`\n${checks - failed} of ${checks} checks passed.`);
process.exit(failed ? 1 : 0);
