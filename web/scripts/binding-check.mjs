// Holds the connector to one base per conversation for products that name no
// conversation (Kimi Code, Google Antigravity), with no product and no GitHub
// token: the real /mcp endpoint runs against the in-memory stand-in for the
// Netlify Blobs store, with GitHub stubbed to say two bases exist. Such a
// product is held to its sign-in (the refresh chain inside its token), even
// when every call arrives on a new MCP session, as Kimi Code's do.
//
// Run from web/ (the condition lets the server-only modules load outside Next):
//
//   npx tsx --conditions=react-server scripts/binding-check.mjs

import { randomBytes } from "node:crypto";

const SITE = "http://localhost:3999";
process.env.CONNECTOR_ENABLED = "1";
process.env.CONNECTOR_SECRET = randomBytes(32).toString("base64");
process.env.SESSION_SECRET = randomBytes(32).toString("base64");
process.env.APP_URL = SITE;
process.env.ALLOWED_GITHUB_LOGINS = "checker";
delete process.env.SIGNUP_ENABLED;
delete process.env.NETLIFY;
delete process.env.SITE_ID;

const A = "acme/one";
const B = "acme/two";
// GitHub, stubbed: both bases have a map; everything else is missing.
globalThis.fetch = async (url) => {
  const path = new URL(String(url)).pathname;
  if (path === `/repos/${A}/contents/context/map.md` || path === `/repos/${B}/contents/context/map.md`) {
    return Response.json({ type: "file", encoding: "base64", content: Buffer.from("# Map\n").toString("base64") });
  }
  if (path === "/user/installations") return Response.json({ installations: [] });
  return new Response("", { status: 404 });
};

const { POST } = await import("../src/app/mcp/route.ts");
const { seal } = await import("../src/lib/connector/seal.ts");

let failed = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks++;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail && !ok ? `  (${detail})` : ""}`);
}

const tokenFor = (chain) =>
  seal("access", { aud: `${SITE}/mcp`, cid: "check", chain, grant: { gh: "stub", login: "checker", team: false } }, 3600);

async function mcp(token, message, { session, protocol = "2025-11-25" } = {}) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": protocol };
  if (session) headers["Mcp-Session-Id"] = session;
  if (protocol === "2026-07-28") {
    headers["Mcp-Method"] = message.method;
    if (message.method === "tools/call") headers["Mcp-Name"] = message.params?.name;
  }
  const r = await POST(new Request(`${SITE}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }) }));
  const text = await r.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    const data = text.split("\n").find((line) => line.startsWith("data: "));
    body = data ? JSON.parse(data.slice(6)) : null;
  }
  return { status: r.status, headers: r.headers, body };
}

const textOf = (answer) => answer.body?.result?.content?.[0]?.text ?? JSON.stringify(answer.body);
const newSession = async (token) =>
  (await mcp(token, { method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "check", version: "1" } } })).headers.get("mcp-session-id");
const call = (token, name, args, { meta, ...options } = {}) =>
  mcp(token, { method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } }, options);
const envelope = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "check", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

const one = await tokenFor("chain-one");
const s1 = await newSession(one);
check("a 2025-11-25 initialize still gets a session id", !!s1);
await call(one, "list_documents", { base: A }, { session: s1 });
const listed = textOf(await call(one, "list_bases", {}, { session: await newSession(one) }));
check("with no conversation id, the first base binds the sign-in", listed === `This sign-in uses the base ${A}.`, listed);

const refused = textOf(await call(one, "list_documents", { base: B }, { session: await newSession(one) }));
check(
  "on a new MCP session, the same sign-in is refused another base, naming only the first",
  refused.startsWith(`Refused: this sign-in uses the base ${A}`) && !refused.includes(B),
  refused,
);
check("and the refusal says to sign in again, not to start a new conversation", /sign in to GTM Base again/.test(refused) && !/new conversation/.test(refused), refused);

const noSession = textOf(await call(one, "list_documents", { base: B }));
check("with no session header at all, the same sign-in is refused another base", noSession.startsWith(`Refused: this sign-in uses the base ${A}`), noSession);

const modern = textOf(await call(one, "list_documents", { base: B }, { meta: envelope, protocol: "2026-07-28" }));
check("under 2026-07-28, the same sign-in is refused another base", modern.startsWith(`Refused: this sign-in uses the base ${A}`), modern);

const two = await tokenFor("chain-two");
await call(two, "list_documents", { base: B });
check("a new sign-in can use the other base", textOf(await call(two, "list_bases", {})) === `This sign-in uses the base ${B}.`);

const conv = { "com.anthropic/session": "v1.check-binding" };
await call(one, "list_documents", { base: B }, { meta: conv });
const named = textOf(await call(one, "list_bases", {}, { meta: conv }));
check("a product that names its conversation is held to the conversation, not the sign-in", named === `This conversation uses the base ${B}.`, named);
const namedRefusal = textOf(await call(one, "list_documents", { base: A }, { meta: conv }));
check("and is refused another base in that conversation, told to start a new one", /this conversation uses the base/.test(namedRefusal) && /start a new conversation/.test(namedRefusal), namedRefusal);
const openai = textOf(await call(one, "list_bases", {}, { meta: { ...envelope, "openai/session": "check-openai" }, protocol: "2026-07-28" }));
check("a new ChatGPT conversation on the same sign-in starts unbound", openai === "This GitHub account reaches no bases yet.", openai);

console.log(`\n${checks - failed} of ${checks} checks passed.`);
process.exit(failed ? 1 : 0);
