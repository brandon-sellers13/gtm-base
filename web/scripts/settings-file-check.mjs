// Holds the Team page's "Add the file teammates need to join" to its rules: it
// adds the template's own .claude/settings.json only where a base has none,
// only for the base's owner, as two commits landed together (the file, then the
// line in the review record that keeps it), so it is never listed as a change
// that skipped approval. The real module runs against GitHub's answers, stubbed
// in place of the network, and every write is recorded.
//
// Run from web/ (the condition lets the server-only modules load outside Next):
//
//   npx tsx --conditions=react-server scripts/settings-file-check.mjs

import { readFileSync } from "node:fs";

const { addSettingsFile, settingsFileMissing, SETTINGS_PATH } = await import("../src/lib/settingsFile.ts");
const template = JSON.parse(readFileSync("src/lib/base-template.generated.json", "utf8"));

const OWNER = "owner@example.com";
const MAP = "---\nkind: map\nowner: owner@example.com\nsources: []\nstatus: draft\n---\n\n# Map\n";

let writes = [];
function github({ hasSettings }) {
  writes = [];
  let made = 0;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const method = init.method ?? "GET";
    if (method !== "GET") {
      const body = JSON.parse(init.body ?? "{}");
      writes.push({ method, path, body });
      if (path.endsWith("/git/trees")) return Response.json({ sha: `tree${++made}` });
      if (path.endsWith("/git/commits")) {
        const sha = `commit${++made}`;
        writes[writes.length - 1].sha = sha;
        return Response.json({ sha });
      }
      if (path.includes("/git/refs/heads/")) return Response.json({});
      return new Response("", { status: 404 });
    }
    if (path === "/repos/acme/base/contents/.claude/settings.json") {
      return hasSettings ? Response.json({ content: "", sha: "s" }) : new Response("", { status: 404 });
    }
    if (path === "/repos/acme/base/contents/context/map.md") return Response.json({ content: Buffer.from(MAP).toString("base64") });
    if (path === "/repos/acme/base") return Response.json({ default_branch: "main" });
    if (path === "/repos/acme/base/git/ref/heads/main") return Response.json({ object: { sha: "tip" } });
    if (path.startsWith("/repos/acme/base/git/commits/")) return Response.json({ tree: { sha: "t0" } });
    return new Response("", { status: 404 });
  };
}

let failed = 0;
let ran = 0;
const check = (name, ok, detail = "") => {
  ran++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failed++;
};
const options = { token: "t", owner: "acme", repo: "base", login: "owner-login" };

// A base made in the app before 0.6.3: no settings file.
github({ hasSettings: false });
check("a base with no settings file is seen as missing it", await settingsFileMissing("t", "acme", "base"));
const done = await addSettingsFile({ ...options, emails: [OWNER] });
check("the owner adds it", done === "added", done);
const trees = writes.filter((w) => w.path.endsWith("/git/trees"));
const commits = writes.filter((w) => w.path.endsWith("/git/commits"));
const moves = writes.filter((w) => w.path.includes("/git/refs/heads/"));
const file = trees[0]?.body.tree?.[0];
const expected = template.files.find((f) => f.path === SETTINGS_PATH)?.content;
check("it writes the template's own settings file, and nothing else", trees[0]?.body.tree.length === 1 && file?.path === SETTINGS_PATH && file?.content === expected);
check("the file pins the marketplace to the release branch", JSON.parse(file?.content ?? "{}").extraKnownMarketplaces?.["gtm-base"]?.source?.ref === "release");
check("then keeps it in the review record, on top of it", commits.length === 2 && commits[0].body.parents[0] === "tip" && commits[1].body.parents[0] === commits[0].sha && trees[1]?.body.tree?.[0]?.path === "work/reviewed-changes.md");
const reviewed = trees[1]?.body.tree?.[0]?.content ?? "";
check("the kept line names the change and who kept it", reviewed.includes("answer=kept") && reviewed.includes("by=owner-login"));
check("both land with one move of the main line, not forced", moves.length === 1 && moves[0].body.force === false);
check("authored with the owner's verified email", commits.every((c) => c.body.author?.email === OWNER));

// Someone who is not the base's owner.
github({ hasSettings: false });
let refused = false;
try {
  await addSettingsFile({ ...options, emails: ["teammate@example.com"] });
} catch (error) {
  refused = error?.code === "not-owner";
}
check("anyone else is refused, and nothing is written", refused && writes.length === 0);

// A base that already has it.
github({ hasSettings: true });
check("a base with the file is not seen as missing it", !(await settingsFileMissing("t", "acme", "base")));
check("and adding it again changes nothing", (await addSettingsFile({ ...options, emails: [OWNER] })) === "already" && writes.length === 0);

console.log(`\n${ran - failed} of ${ran} checks passed.`);
process.exit(failed ? 1 : 0);
