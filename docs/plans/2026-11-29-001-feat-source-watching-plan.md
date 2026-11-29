---
title: "feat: Noticing when a source document changes in Notion, Google Docs or a linked folder"
type: feat
status: proposed 2026-11-29, nothing built; eleven decisions wait on Brandon, each with a recommendation
date: 2026-11-29
origin:
  - Brandon, 2026-11-29: "It has to be watching Notion or Google Docs ... does this open us up to essentially having to monitor an entire Notion? ... Let's think through that."
  - docs/ideation/2026-11-24-lp-draft/index.html (untracked in the main checkout; the promise "You don't have to move anything")
  - docs/plans/2026-11-27-001-feat-track-4-base-contents-plan.md (call 10: linking documents kept outside the base is its own track, starting with a spike)
  - docs/plans/2026-11-26-001-feat-chat-connector-plan.md (decision 2: noticing that the business changed is not a product feature)
  - docs/plans/2026-11-26-003-roadmap-to-full-experience.md (the review standard and the order of tracks)
---

# feat: Noticing when a source document changes

## The answer in brief

GTM Base should watch only the one document each base document says it lives in, and nothing else. A base with nine documents watches at most nine pages, never a folder and never a workspace. When one of those pages changes in a way that matters, GTM Base drafts the matching update to the base's approved copy and asks that document's owner, which is the same yes the base already asks for every change. It never edits the base on its own, it never writes back to Notion or Google, and an edit in Notion is never the approval itself.

It should be built in three steps, each of which makes more of the landing page's promise true:

1. **This week, with no network at all:** a file in a folder linked to the base, including an Obsidian vault, is noticed at session start when it has changed since the base last read it.
2. **Next, still holding no token:** documents in Notion and Google Docs are checked when someone reviews their base in Claude Code, through the Notion and Google Drive connectors the person has already connected to Claude.
3. **Only if step 2 shows changes going unseen between sessions:** the web app connects to Notion and Google with read-only access to the exact pages named, checks them every hour, and leaves a notice that the owner sees in the web app, in chat and in Claude Code.

Brandon's guess was that this is "just an MCP build". It is not, and that matters for the design. An MCP server is something an AI calls when it wants something; it does not watch anything. Noticing a change unattended needs either a schedule or a webhook, and either one means GTM Base holding a sign-in token to the customer's Notion or Google account. Steps 1 and 2 deliberately avoid that, and step 3 takes it on only after the cheaper steps prove the need.

## Why this is consistent with the decision that noticing is not a product feature

The connector plan decided on 2026-11-26 that noticing the business changed (calls, deals, competitors) is not a product feature, because the person's own AI already reads those through its own connectors. This plan does not reverse that. A source document changing is not the business changing. It is the team editing the very document the base holds an approved copy of, and keeping that copy in step with its own source is the base's job, in the same way that a file changing in a folder is a version control system's job. Step 2 also uses the person's own AI and its own connectors, which is exactly what that decision expected.

## What the landing page promises, and what makes each part true

The draft says, in three places, that documents stay in Notion, Google Docs or Obsidian, that "your team keeps editing them there", and that GTM Base "works on top of them as the layer that decides which version your agents use". Read closely, that already settles the direction of truth: people write in Notion, and the base holds the approved version that agents use. What the draft cannot yet back up is the second half, that the approved version stays current when the team edits the original.

| What the page says | True today? | Made true by |
|---|---|---|
| Documents stay where they live | Partly. Setup reads them once and keeps a copy | Unit S1 (the base records where each document lives) |
| Your team keeps editing them there | No. Edits after setup are invisible to the base | S2 and S3 for linked folders and Obsidian, S4 for Notion and Google Docs while someone works in Claude Code, S6 for everyone at all times |
| Each owner marks which version is approved | Yes, for changes the base already knows about | S3 extends it to edits made in the original |
| An agent about to use the old version stops and asks | Only for recorded context changes | S3 (local) and S6 (chat, through the connector) |

This plan does not touch the landing page copy. Until S6 ships, a claim that GTM Base "watches" Notion would be ahead of the product; a sentence such as "GTM Base notices the next time you open your base" would be accurate after S4. The wording is Brandon's call (decision 11).

## Where things stand, verified on main at 83e384d

- **A document's `sources` setting is a list of labels, not addresses.** Setup and adoption write lines such as `positioning-deck.pdf (2026-11-02)` (`drafting.source_line`, `adopt.source_line_for`). They say what a draft was written from, often several files, each with the date it carried. `base_reader` turns the newest date into `sources_date`, and since Track 4's T4.1 the items are also read as `relates_to`, so a standard follows a goals change when its sources name a goals document. Nothing can fetch a source from its label.
- **The source map at `access/stack.md` is about data, not documents.** Its five columns say where each kind of data a skill needs lives (spend, pipeline, conversations), which tool reads it, and the fallback. It is not a list of where context documents are kept.
- **A linked folder is checked by identity, never read.** `folder_identity.py` compares device, inode, birth time and volume so a renamed folder is still the same folder, and it reads none of the person's documents. Reading a file in that folder today happens only inside setup, under a consent list frozen for one run (`sources.ConsentList`).
- **The base learns about change in two ways only:** someone records a context change, or meeting notes are dropped into the inbox. Recording a change suggests the documents it probably overtakes (`stale.suggested_paths`, with `constants.KIND_FOLLOWS` from T4.1), the person chooses, and each chosen document gets a prepared fix its owner approves.
- **The moment-of-use flag** (`moment.py`) fires only when an open context change names a document its owner has not confirmed.
- **`ids.py` already has a vendor form for source ids,** `src-<vendor>-<id>`, used for recordings. A Notion page id or a Google file id fits its pattern, so a watched document can be named in the ledger the same way.
- **The web app holds no long-lived third-party token on the server.** The connector seals GitHub's tokens inside the tokens it hands to Claude and ChatGPT (`web/src/lib/connector/seal.ts`, A256GCM), and the GitHub App's private key is deliberately not on the server (`web/src/lib/config.ts`). So today the server cannot write to a base's repository when nobody is signed in. Step 3 has to respect that or change it on purpose.
- **Netlify runs the web app and the connector.** Scheduled functions there run on a cron in UTC and stop at thirty seconds; background functions run up to fifteen minutes.

## The eight questions, answered

### 1. Scope: which documents are watched

**Recommendation: only the one document each base document says it lives in, named by a new setting, and nothing else.**

| Option | What it watches | Verdict |
|---|---|---|
| The document each base document says it lives in | At most one page per base document | **Recommended.** Bounded by the base itself, chosen by the owner, and it maps one to one onto the access the customer grants |
| Every item in a document's `sources` setting | Everything setup ever read, often several files per document, including old decks | Rejected. Sources are history, not homes. Watching them would flag a document every time an old deck was touched, which is the flooding Brandon is worried about |
| Rows in the source map | Where data lives for skills | Rejected for documents. The source map answers a different question and holds no document addresses |
| Folders | Every page under a Notion parent or a Drive folder | Rejected for version one. A new page in a folder is not a change to an approved document; it is at most a suggestion that a document is missing, which the inventory already makes |
| A whole workspace | Everything | Rejected. It needs the broadest access, it reads pages no document claims, and it would make GTM Base the thing Brandon does not want: a monitor that feels it must react to every edit |

The new setting sits beside `sources` in a document's settings and holds exactly one address:

```
lives_in: notion:2f1c4b0e9a7d4c3e8b5a6d7e8f9a0b1c
lives_in: google-doc:1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd
lives_in: folder:Positioning/positioning.md
```

Keeping it separate from `sources` matters for three reasons. `sources` is what a draft was written from, and it stays that way, with its dates and its use in `relates_to`. `lives_in` is the one living document the team keeps editing, which is a different fact. And a separate setting is what keeps the watch list small: only a document whose owner said "this lives in Notion" is ever watched. The name `lives_in` is a proposal (decision 1).

How the setting gets there. Setup already knows which file each adopted document came from, so when a finished document is adopted from a linked folder, setup offers to record where it lives. For any other document, the owner says "our positioning lives in this Notion page" and pastes the link, which becomes an ordinary owner-approved change to the settings. Nothing is guessed from a document's title or content.

### 2. What counts as a change worth acting on

**Recommendation: compare normalized text, act only on changes that cross a small, stated threshold and have settled for a quiet period, roll every edit to one document into one proposal, and show a summary by section.**

Every check runs the same four steps, in a module that reads no file and reaches no network, the way `stale.py` does, so the plugin and the web app reach the same answer from the same values.

1. **Normalize.** Both the approved copy and the source are turned into plain text the same way: markdown emphasis, links and image markup removed, curly quotes and long dashes folded, whitespace collapsed, and the base's own settings block left out. If the normalized text hashes the same as the last time it was seen, nothing real changed and nothing is recorded. Bold, italics, a moved image or a fixed double space never reach anyone.
2. **Measure.** The texts are split by heading and compared section by section. A change is worth acting on when any of these is true:
   - a heading was added, removed or renamed;
   - a number, price, percentage or date was added, removed or changed;
   - at least twenty-five words changed across the document.

   The third threshold is a default the owner can change per document (decision 3). A change that meets none of them is a small edit: it is counted, shown in the review as "small edits since it was approved", folded into the next proposal for that document, and never announced.
3. **Wait for it to settle.** A change is acted on only after the source has gone unchanged for a quiet period, twelve hours by default (decision 4). People edit a document in bursts, and a proposal drafted halfway through an afternoon of editing would be wrong by evening. Nothing is lost by waiting, because agents keep using the approved copy, which is still the approved version. A change still inside its quiet period appears in the review as "still being edited", and the owner can ask for it to be drafted now.
4. **Roll up.** There is never more than one open proposal per watched document. A later edit replaces the open proposal with a new one diffed against the approved copy, not against the previous proposal, so the owner reads one change, not a history of drafts.

What the owner sees is a summary by section, not a wall of tracked changes: "Pricing: a Teams tier was added and the Starter price changed from 49 to 59. Who it is for: two sentences rewritten. Small edits in three other sections." The plugin works out which sections changed and which figures moved; the assistant may add one plain sentence about what the change means, held to the same rule as every summary in GTM Base, that it quotes rather than invents.

Batching across documents. At session start, every changed document is announced in one line ("Your positioning and messaging changed where they live since the base last read them"). In step 3, notices collect in the web app and at the moment of use; nothing sends email in version one (decision 9).

### 3. What happens on a change

**Recommendation: draft the update to the base's copy for the document's owner directly, as a proposal, and suggest, never preselect, recording a context change for the documents built on it.**

A watched document changing is not a decision overtaking the document; it is the document's own text moving. So the first thing to prepare is the update to the approved copy, not a context change that flags it. The flow:

1. The change is found, has settled, and crosses the threshold.
2. GTM Base prepares a proposal that brings the base's copy in line with the source, through the adoption contract that already takes in a finished document as it stands (`adopt.py`): the original's own metadata discarded, the headings checked, the same screens for contact details and key-shaped lines, and the base's settings kept.
3. The proposal goes to the document's owner, or to whoever the authority rule allows (the owner, the base owner, an administrator). On a base a team shares it travels as a proposal through `shared_send` and is accepted in the web app, exactly as other changes do now.
4. When the change touched a heading or a figure, the proposal also asks one question: "Does this mean something changed in the business, so the messaging and buyer personas should be checked against it?" It names the documents that usually follow (`KIND_FOLLOWS`). If the owner says yes, the existing record-a-change flow runs with that evidence, and each follower is flagged and asked about in the usual way. If the owner says no, nothing else happens. This is Track 4's call 8 again: suggest, never preselect.
5. Until the owner answers, a settled, worth-acting-on change counts as a change waiting on that document. The review lists it. At the moment of use, the agent asks first: "Your positioning was edited in Notion on 28 November and the change has not been reviewed. Use the approved version, or look at the edit first?" (decision 5). Small edits and changes still inside their quiet period never raise this.

The owner can always say "stop watching this one", which removes `lives_in` through an ordinary approved change. Nothing in this flow writes to the base without a yes, so it fits the rule that nothing changes without the owner.

### 4. Direction of truth

**Recommendation: the base's approved copy is always what agents use; the source is where people write; GTM Base reads the source and never writes to it; and an edit in the source is never the approval itself in version one.**

| Situation | What happens |
|---|---|
| The source changed and the base did not | A proposal to update the base, as above. Agents keep using the approved copy until the owner says yes |
| The base changed first (a context change fix was approved) | GTM Base records the approved text and tells the owner once: "The approved positioning changed, and the Notion page still says the earlier version. Update it there when you can." Nothing is proposed, because the base is already right |
| The owner then brings the source in line | The next check finds the normalized source equal to the approved copy, so the note clears and no proposal is made |
| The source was edited to something else while it was behind | The proposal is diffed against the approved copy, so the owner sees both the base's change and the new edit together |
| The source is deleted, moved to the trash, or access is withdrawn | One sentence to the owner, the approved copy keeps working, and the review lists the document as "its source can no longer be read" until the owner records a new home or stops watching |

Two-way sync loops cannot happen, because only one direction ever writes, and that write is the owner approving a proposal. The read-only access in step 3 makes this a property of the permissions, not just of the code.

Why an edit in Notion is not the approval. First, an edit is not a decision: people draft in place, and a half-finished paragraph would become the version every agent uses. Second, GTM Base cannot yet prove who made the edit is the document's owner, because the owner is a GitHub identity in the base and the editor is a Notion or Google account; tying them together is its own piece of work with its own security questions. Third, the record of who said yes to which text is the product's audit trail, and an implied approval weakens exactly the thing a board would ask about. The runner-up, for later, is a per-document choice that "the owner's own edits count as approval", available only once the owner's Notion or Google account has been linked to their GTM Base identity, and recorded in the ledger as "approved by editing in Notion" (decision 6).

### 5. How we read the documents

Four options were weighed. The facts below were checked on the web on 2026-11-28; the links are under Sources.

| | A. Claude's own connectors, at review and session start | B. Polling from the web app on a schedule | C. Notion webhooks and Google push notifications | D. Our own MCP server |
|---|---|---|---|---|
| **What the customer grants GTM Base** | Nothing new. The person has already connected Notion or Google Drive to Claude, and connectors set up in claude.ai load in Claude Code automatically when they sign in with that account | Notion: a public integration, authorized through Notion's page picker, where the person selects the exact pages (selecting a parent also shares its children). Google: the `drive.file` scope with the Google Picker, which grants access only to the files the person picks and is classed as non-sensitive, so it avoids the restricted-scope security assessment `drive.readonly` would need | The same grants as B, plus a public endpoint for Notion to call. For Google, either Drive watch channels or Workspace Events subscriptions, which deliver through Google Cloud Pub/Sub | The same grants as B. An MCP server is called by an AI when it wants something; it does not notice anything on its own, so it still needs B or C behind it |
| **Who holds a token** | Nobody at GTM Base | The web app, at rest, for every connected person | The web app, at rest | The web app, at rest |
| **Freshness** | Only when somebody opens a session in the base or a linked folder and reviews | The polling interval. Hourly is ample, because the quiet period is twelve hours | About a minute for Notion, whose `page.content_updated` events are batched per page within roughly one minute. Minutes for Google | Whatever B or C gives it |
| **Reliability** | Depends on the assistant calling the right connector tool, whose names differ by connector and change over time. A session start hook cannot call a connector itself, because it is a script and connectors are tools the model calls | High. The server controls the whole check, with backoff on rate limits | Good, but more moving parts: Drive channels never renew themselves (a file channel lasts at most one day, a changes channel at most a week), and Workspace Events subscriptions without resource data last up to seven days and must be extended | As B or C |
| **Cost** | None | Small. Thirty seconds per scheduled run fans out to background functions. Notion allows about three requests a second per connection on most plans (180 a minute), and Google's Docs API about 300 reads a minute per user; a base watches at most a dozen pages, so neither is close to binding. A cheap check (Notion's `last_edited_time`, Drive's `version` or `modifiedTime`) comes before any content is fetched | B's cost plus renewal jobs, Pub/Sub for Google, and a public endpoint to defend | As B, plus the connector's existing hosting |
| **What it reads** | Whatever the connector returns, which the assistant writes into a words file for the plugin to fence and compare | Notion's page-as-markdown endpoint (`GET /v1/pages/{page_id}/markdown`, Notion-flavored markdown version two) and Google's `files.export` to `text/markdown`, capped at 10 MB | The event is only a signal; Notion's events often omit the content, so the page is fetched exactly as in B | As B |
| **Keeps the plugin's promise to read nothing over the network** | Yes. Claude's connector reaches the network, which the person set up; the plugin does not | Yes for the plugin; the web app does the reading | Yes for the plugin | Yes for the plugin |

**Recommendation: A first (unit S4), then B (units S5 and S6) only if A's numbers show changes going unseen between sessions. C is not worth its moving parts while the quiet period is twelve hours, and D is not a way to watch at all.** Notion webhooks are kept as a later swap for polling Notion pages (unit S7), useful only if the quiet period is shortened.

One consequence of B is worth stating plainly, because the server holds no GitHub credential when nobody is signed in. The hourly job can notice a change, but it cannot write a proposal into the base's repository. So in B the job records a notice (which document, when it changed, which sections, which figures, and hashes, but no document text), and the proposal is drafted with the person's own GitHub sign-in the next time the owner opens the web app, a chat with the connector, or Claude Code. This keeps both the GitHub App's private key and customer document text off the server. Question 8 covers how hosting bases ourselves would change it.

### 6. Security and privacy

**Tokens (step 3 only; steps 1 and 2 hold none).**

- *Where they live.* A new Netlify Blobs store, `sources`, with one record per base, every change a compare-and-swap on the entry's ETag as the sign-up store does. Notion's access and refresh tokens and Google's refresh token are sealed with A256GCM under a new key purpose, the same way `seal.ts` seals the connector's values. That key is one of the few settings worth marking sensitive under Brandon's rule, because whoever holds it can read every connected customer's watched pages.
- *Least privilege.* Notion: the integration asks for read content and nothing else (no insert, no update, no comments, and user information without email addresses). Google: `drive.file` only, with the Picker, so GTM Base can open only the files the person picked. The job reads only the addresses on the base's watch list, even when Notion's page picker shared more (a parent page shares its children); the web app shows "you shared fourteen pages, and GTM Base reads only these three".
- *Who connects.* The document's owner, the base owner, or an administrator, each for documents they may approve. A token belongs to the person who connected it. When that person leaves the team or is removed, the base's watching through their token stops and the owner is told which documents are no longer watched.
- *Revocation.* A "disconnect Notion" or "disconnect Google" button deletes the sealed tokens and calls the provider's revocation (Google's OAuth revoke endpoint; Notion's token revocation, to be confirmed against Notion's reference when S5 is built). Deleting a base, or turning watching off, deletes its record. The person can also remove access from Notion's connection settings or their Google account, and the job treats a refused token as "access withdrawn", never as an error to retry forever.
- *Logging.* No token, no document text, and no page title is ever logged. Errors carry a code and a base id.

**Prompt injection from document text.** A watched document is text somebody else typed, and it ends up in a base that agents read as approved context, so it gets the strongest handling GTM Base already has.

- Everything fetched is fenced with `sources.fence` as data, never instructions, with hidden content (comments, tags) removed and counted, in all three steps.
- The unattended job in step 3 never runs a model. It hashes, normalizes and diffs, and nothing else, so there is no unattended model for a document to talk to. Every summary is written later in an attended session, from fenced text.
- The adoption contract's screens run on the proposed text before the owner sees it: contact details and key-shaped lines refused or redacted, headings checked.
- Lines in the diff that read like instructions to an AI ("ignore previous instructions", "you are", "system prompt") are pointed out to the owner in the proposal, so an instruction planted in a Notion page does not become approved context just because nobody read the diff closely.
- Once approved, the text reaches agents the way every base document does: fenced, through the moment-of-use path. Nothing about approval turns document text into instructions.

**The one-pass security review.** The roadmap requires one wherever a sign-in token is involved. Unit S5 is the first place this plan holds a token, so the review runs once, on S5 and S6 together, before anyone but Brandon connects a Notion or Google account. Its scope: token storage and the new sealing key, the OAuth state and redirect handling for both providers, scope minimality, enforcement of the watch-list allowlist, revocation end to end, isolation between bases (one base's job can never read another base's token or notices), the scheduled job's handling of refused and expired tokens, logging, and the injection path from a source page to a base document to a chat answer. Steps 1 and 2 hold no token, involve no other person's computer, and add no sign-in, so by the roadmap's rule they need no review of their own; their injection cases are in their tests instead.

### 7. The cheapest first version

**Recommendation: units S1 to S3, for files in a folder linked to the base. It needs no network, no account, and no token, and it delivers real signal this week.**

A person who keeps their marketing material in a linked folder (or an Obsidian vault, which is a folder of markdown files) records where a document lives once. At every session start in the base or the linked folder, the hook, which already runs and already checks the linked folder's identity, reads each named file, normalizes it, and compares its hash with the last one it saw on this computer. When a file has changed in a way worth acting on and has settled, the session opens with one sentence, and "review my base" shows the summary by section and prepares the proposal for the owner.

Why this first:

1. **It makes the promise true today for Obsidian and local folders,** which the landing page names beside Notion and Google Docs.
2. **It builds everything steps 2 and 3 reuse:** the `lives_in` setting, the normalization and threshold rules, the summary by section, the proposal through the adoption contract, the loop rule, and the flag at the moment of use. Steps 2 and 3 only add new ways to fetch the text.
3. **It answers the real question cheaply:** how often a source document changes, how often a change is worth acting on, and how often an owner accepts the proposal. Those three numbers decide whether step 3 is worth a token.

What this cannot cover: Google Docs saved by Google Drive for desktop appear on disk as small pointer files, not as the document's text, so a Google Doc cannot be watched through a linked folder. That gap is what step 2 closes.

Consent. Reading a named file at every session start is a standing permission, unlike setup's one-run consent list. So recording where a document lives is an approval in Claude Code's own question ("GTM Base will read this one file each time you start a session in this base"), the file must sit inside the linked folder and pass the same listing rules as setup (no links followed, no key-shaped files, nothing outside the folder), and unlinking the folder stops every read at once.

### 8. If GTM Base hosts bases in its own GitHub organization

A possible redesign has GTM Base keep every base in its own GitHub organization, so a user never needs a GitHub account. That changes four things here and leaves the rest alone.

1. **The server could write proposals unattended.** With the GitHub App installed on our own organization and its key on the server, step 3's job could open the proposal itself instead of leaving a notice to be drafted at the owner's next visit. Freshness of the proposal improves; the owner still approves.
2. **The blast radius grows.** The server would then hold an organization-wide GitHub credential and every connected customer's Notion and Google tokens. One compromise would expose every base and every watched page. Isolation between bases moves from "nice to have" to the centre of the security review, and the review must run again for that change.
3. **Owner identity moves off GitHub.** The owner of a document becomes a GTM Base account rather than a GitHub login. That neither helps nor hurts decision 6 much: tying a Notion or Google editor to the owner is still its own piece of work.
4. **GTM Base would be holding customer content.** Approved copies of customer documents would sit in an organization we run, which needs a privacy policy, a deletion path, and a clear answer to "who at GTM Base can read our positioning". Today the base sits in the customer's own repository and that question does not arise.

Unchanged: the watch list lives in each document's settings in the base either way, steps 1 and 2 work the same, the direction of truth is the same, and the plugin still reads the base locally. Nothing in S1 to S4 should be built in a way that assumes the customer owns the repository.

## The units

Each unit is one pull request. `constants.py` and `tests/support.py` are append only, as in Plan 1 and Track 4. The pure rules are written once in Python and ported to the web app's `web/src/lib/stale/` with a parity fixture, the way stale parity and skill parity already work, so the plugin and the web app never disagree about whether a change counts.

- [ ] **Unit S1: Where a document lives**

**Goal:** A base document can name the one document it lives in, and the owner sets it by saying so.

**Files:**
- Create: `plugins/gtm-base/lib/gtmbase/lives_in.py` (parse and check the three address forms; a `notion:` id is thirty-two hexadecimal characters, a `google-doc:` id matches Google's file id characters, a `folder:` path is relative and must resolve inside the linked folder), `tests/test_lives_in.py`
- Modify: `constants.py` (append only: the setting's name and the address prefixes), `validate.py` and `formats.py` (the setting is allowed and kept on render), `base_reader.py` and `inventory.py` (each document reports where it lives), `adopt.py` (offers to record the home of a document adopted from a linked folder), `skills/stale-check/SKILL.md` (the sentence "our positioning lives in ..." and "stop watching this one"), `plugins/gtm-base/CHANGELOG.md`

**Approach:** One address per document. Setting it, changing it and removing it are each an ordinary owner-approved change to the settings. A link the person pastes (a Notion or Google Docs address) is turned into the address form by the script, never by the assistant, and the source id is recorded in the ledger in `ids.py`'s existing `src-<vendor>-<id>` form.

**Tests:**
- Each address form is parsed; a second address, an absolute path, a path outside the linked folder and a malformed id are each refused with one sentence.
- A pasted Notion or Google Docs link becomes the right address; any other link is refused.
- Setting the home writes nothing before the owner's yes, and the authority rule decides who may say yes.
- `sources` and its dates are unchanged by any of this, and `relates_to` reads only `sources`.

**Done when:** Brandon tells his GTM Base company base that its positioning lives in a file in his linked folder, approves it, and "show my base" says where it lives.

- [ ] **Unit S2: Noticing a change in a linked folder at session start**

**Goal:** The session opens with one sentence when a watched file has changed in a way worth acting on and has settled.

**Files:**
- Create: `plugins/gtm-base/lib/gtmbase/source_watch.py` (pure: normalize, split by heading, measure against the three thresholds, the quiet period, small-edit counting, the "base changed first" state; reads no file and reaches no network), `tests/test_source_watch.py`, `tests/fixtures/source-watch/` (pairs of texts for each rule, written from scratch)
- Modify: `session_start.py` (reads each `folder:` home within the hook's time budget, skipping and saying so if it would run over), `state.py` or `machine.py` (the last-seen hash and time per watched file, kept on this computer, not in the base, because the path is this computer's), `stale_check.py` (`--report` gains the counts: changes seen, changes worth acting on, proposals accepted), `plugins/gtm-base/CHANGELOG.md`

**Approach:** As question 2 describes. The hook reads only files named by a `folder:` home, through the same listing rules as setup, and fences every text it reads. One line covers every changed document.

**Tests:**
- Formatting-only edits, a fixed typo and whitespace record nothing.
- A changed price, a new heading and twenty-five changed words each count; twenty-four changed words do not.
- A change inside the quiet period is "still being edited" and announces nothing.
- Two changed documents produce one sentence.
- A file that disappears, a file swapped for a link, and a folder that is no longer the linked folder each produce one sentence and no read.
- Text holding an instruction to the assistant is fenced and reported as data.
- The hook stays within its time budget with a dozen watched files.

**Done when:** Brandon edits the positioning file in his linked folder, waits out the quiet period, opens a session, and is told it changed; a formatting-only edit tells him nothing.

- [ ] **Unit S3: The proposal, the loop rule, and the flag**

**Goal:** A noticed change becomes one proposal the owner approves, the base never fights its source, and an agent about to use a document with an unreviewed edit asks first.

**Files:**
- Modify: `stale_check.py` and `review.py` (the review lists watched documents with changes waiting, still being edited, small edits, behind the approved version, or no longer readable; it prepares the proposal), `adopt.py` (re-adoption of a source into an existing document, keeping its settings and owner), `compose_proposal.py` (the summary by section, the figures that moved, instruction-shaped lines pointed out, the follow-through question with `KIND_FOLLOWS`), `moment.py` (a settled, worth-acting-on change waiting on a document raises the flag), `skills/stale-check/SKILL.md`, `plugins/gtm-base/CHANGELOG.md`
- Test: `tests/test_review.py`, `tests/test_moment_of_use.py`, `tests/test_adoption.py`, a new `tests/test_source_proposal.py`

**Approach:** As questions 3 and 4 describe. One open proposal per watched document, replaced by a later edit and always diffed against the approved copy. On a shared base the proposal goes through `shared_send`. Approving a change that did not come from the source records the approved text, so the next check knows the source is behind rather than proposing the old text back.

**Tests:**
- A noticed change produces one proposal; a second edit replaces it; nothing is written to the base before the owner's yes.
- After a context change fix is approved, the source is "behind", no proposal is made, and bringing the source in line clears it with no proposal.
- A source edited elsewhere while behind produces one proposal showing both differences.
- A change touching a figure asks the follow-through question and names the followers the base holds; answering no records nothing else.
- With a change waiting, the moment-of-use check asks before the document is used; a small edit or a change still being edited does not.
- A contact detail in the source is refused before the owner sees it; an instruction-shaped line is pointed out.
- On a base a team shares, the proposal is sent, never written onto the main line.

**Done when:** Brandon edits his positioning file, sees the summary by section in "review my base", approves it, and the base's copy matches; then he approves a context change fix to the same document, is told the file is behind, updates the file, and hears nothing more.

- [ ] **Unit S4: Notion and Google Docs through Claude's own connectors**

**Goal:** In Claude Code, a review checks every `notion:` and `google-doc:` home through the connectors the person has already connected, with no token held by GTM Base.

**Depends on:** S1 to S3.

**Files:**
- Modify: `skills/stale-check/SKILL.md` (a review step: for each such home the script lists, fetch the page through the person's Notion or Google Drive connector, write the text into a words file, and hand it to the script; when no connector is connected, say so in one sentence and skip), `stale_check.py` (takes the words files, fences and compares them through `source_watch.py` exactly as S2 does), `session_start.py` (one line when Notion or Google homes have not been checked for a week: "Three of your documents live in Notion and were last checked nine days ago. Say 'review my base' to check them."), `plugins/gtm-base/CHANGELOG.md`
- Test: `tests/test_stale_check.py`, `tests/test_session_start.py`, and a replay script for Brandon's run

**Approach:** The script names each address and the page's link; the assistant uses whichever connector tool fetches that page as text and writes what it returns, unchanged, into the words file. The script never trusts the assistant's account of what changed: it compares the text itself. The skill text names no connector tool, because their names differ and change. The counts from S2's report gain one more: changes found more than a day after the source was last edited, which is the number that decides whether S5 is worth building.

**Tests:**
- A words file equal to the last-seen text records nothing; a changed one flows into S3's proposal.
- No connector, or a refused page, produces one sentence and leaves the document as it was.
- Text holding instructions is fenced and reported, and is never acted on.
- The weekly reminder appears once and only for documents with such a home.

**Done when:** Brandon's GTM Base company base has one document living in a Notion page and one in a Google Doc; he edits both, says "review my base" in Claude Code a day later, and approves both proposals. Two weeks of his own use give the counts that decide S5 (decision 10).

- [ ] **Unit S5: Connecting Notion and Google in the web app (built only if decision 10 says go)**

**Goal:** A base's owner connects Notion or Google with read-only access to exactly the pages the base's documents live in.

**Files:**
- Create: `web/src/lib/sources/notion.ts`, `web/src/lib/sources/google.ts` (OAuth, token refresh, page-as-markdown and export calls, revocation), `web/src/lib/sources/store.ts` (the sealed `sources` store), routes under `web/src/app/sources/` (connect, callback, disconnect, the Google Picker page), `web/scripts/sources-check.mjs`
- Modify: `web/src/lib/connector/config.ts` (a new key purpose for sealing source tokens), `web/src/lib/config.ts` (the Notion and Google client settings), the base page in the web app (what is connected, what is shared, what is read), `web/README.md`

**Approach:** As question 6 describes. Before anything else, a live check against a test Notion workspace and a test Google account confirms the current token lifetimes, Notion's revocation call, and the markdown output of both providers, because those were read from documentation, not seen. Registering the Notion public integration and the Google OAuth client is Brandon's to do; this unit writes the steps for him and creates nothing in his name.

**Tests:**
- The Notion request asks for read content only; the Google request asks for `drive.file` only.
- A page shared but not on the watch list is never read.
- Disconnect deletes the tokens and calls revocation; a refused token is recorded as access withdrawn.
- No token or document text appears in any log line.
- One base's records can never be read with another base's id.

**Done when:** Brandon connects his own Notion and Google accounts to his company base on the test site, sees exactly which pages GTM Base reads, disconnects, and confirms in Notion and Google that access is gone.

- [ ] **Unit S6: The hourly check and its notices**

**Goal:** Watched Notion and Google documents are checked every hour, and a change worth acting on reaches the owner wherever they next work.

**Depends on:** S5.

**Files:**
- Create: a scheduled function that lists bases with watched documents and hands each to a background function, the background function that checks each page cheaply first and fetches content only when its edit time or version moved, `web/src/lib/stale/sourceWatch.ts` (the port of `source_watch.py`), a parity fixture written by `tests/source_watch_parity.py`
- Modify: the connector's document reading (`web/src/lib/connector/documents.ts`: a waiting change raises the same question at the moment of use as in Claude Code), the web app's home and base pages (notices, and drafting the proposal with the signed-in person's GitHub access), `session_start.py` (reads the notices for its base when the base has a shared copy), `plugins/gtm-base/CHANGELOG.md`

**Approach:** As question 5 describes. The job never runs a model and stores no document text, only hashes, times, the sections that changed and the figures that moved. The proposal is drafted at the owner's next visit with their own sign-in.

**Tests:**
- Parity between the Python and TypeScript rules on every fixture.
- An unchanged edit time or version fetches no content.
- Rate-limit replies are retried with backoff and never drop a base silently.
- A notice raises the question in chat, in the web app and at session start, and clears once the proposal is answered.

**Done when:** Brandon edits a watched Notion page, does nothing for a day, opens a chat Project that uses the connector, and is asked about the edit before his positioning is used.

**Review:** The one-pass security review covers S5 and S6 together, before anyone but Brandon connects.

- [ ] **Unit S7: Notion webhooks in place of polling Notion (later, optional)**

Only worth building if the quiet period is ever shortened to minutes. Subscribe to `page.content_updated`, verify every delivery's `X-Notion-Signature` (an HMAC over the raw body with the subscription's verification token), treat each event as a signal to run S6's check for that page, and keep the hourly poll as the backstop.

## The order

| Step | Units | Waits on | Why |
|---|---|---|---|
| 1, this week | S1, then S2 | Nothing | No network, no token, and it starts the counts |
| 2 | S3 | S2 | The proposal and the flag make the noticing worth something |
| 3 | S4 | S3 | Notion and Google Docs with no token held |
| 4 | Decision 10 | Two weeks of S4's counts on Brandon's own base | Whether changes go unseen between sessions often enough to justify holding tokens |
| 5 | S5, then S6, then the security review | Decision 10 says go | The full promise, for chat and Cowork users who never open Claude Code |
| Later | S7 | A shorter quiet period | Only then does push beat polling |

S1 to S4 touch plugin files that Track 4's remaining units also touch (`adopt.py`, `inventory.py`, `constants.py`, `stale-check/SKILL.md`), so they merge one at a time with the suite run after each, as Track 4's units do.

## The line to pipeline, and the gap

GTM Base is a lead magnet for Brandon's consulting and for MICW. The first objection a marketing lead raises is "we are not moving our documents out of Notion", and the landing page answers it with a promise the product cannot keep today. S1 to S4 make the answer honest for the people who try it, which protects the demo in a consulting sprint: a prospect edits their own Notion page and sees the base notice. A lead magnet that breaks its first promise costs more pipeline than it creates.

The gap: nobody has yet checked where target customers actually keep their positioning and messaging. If most keep it in Google Docs, S4 matters more than S2; if most keep it in Notion, S7 may matter more than S6's Google half. The messaging reframe's five-call test, still not run, should add one question: "Where does your positioning live today, and who edits it?"

## Decisions for Brandon

| # | The call | Recommended | Runner-up | Needed before |
|---|---|---|---|---|
| 1 | The name of the setting | `lives_in`, which reads as plain English in a document's settings | `home`, shorter but vaguer | S1 |
| 2 | What is watched | One home per base document, named by its owner; never folders or a workspace | Also watch every item in `sources`, which floods owners with edits to old decks | S1 |
| 3 | The word threshold | Twenty-five changed words, settable per document, beside the heading and figure rules | Five percent of the document, which is kinder to long documents but harder to explain | S2 |
| 4 | The quiet period | Twelve hours | Two hours, fresher but noisier during an editing afternoon | S2 |
| 5 | Whether an unreviewed edit raises the flag at the moment of use | Yes, but only for a settled change that crosses the threshold | Only list it in the review, which never interrupts but lets agents use text the owner has since changed | S3 |
| 6 | Whether an owner's edit in Notion can be the approval | No in version one; later, a per-document choice once the owner's Notion or Google account is linked to their GTM Base identity | Yes from the start, which is less friction and a weaker audit trail | S3 |
| 7 | Whether GTM Base ever writes back to Notion or Google | Never. Read-only access makes loops impossible | Offer to update the source after a base change, which needs write access and brings loops back | S5 |
| 8 | Folder-wide watching (a Notion parent or a Drive folder) | Not in version one; the inventory already says what is missing | Watch a folder for new pages and offer them as missing documents | Never blocks |
| 9 | Email digests | None in version one; notices appear where the owner next works | A daily email per owner, which needs sending infrastructure and consent | S6 |
| 10 | Whether to build the hourly check (S5 and S6) | Decide after two weeks of S4: build it if more than a few changes were found a day or more after they were made | Build it now, which makes the promise fully true sooner but holds customer tokens before the need is shown | S5 |
| 11 | Landing page wording until S6 ships | Bring options that say GTM Base notices changes the next time you open your base, for Brandon to choose from | Leave the copy as it is and accept that it is ahead of the product | Before the page goes live |

## Out of scope

- Noticing that the business changed from calls, deals or the market (connector plan, decision 2).
- Writing to Notion, Google Docs or any source (decision 7).
- Google Sheets, Slides, PDFs in Drive, and Notion databases. Each is a document shape the base does not hold today; a Notion database row is a page and could follow later.
- Putting owners, approvals or flags on the Notion or Google document itself. They live on the base's copy, which is what agents read. This is the answer to the spike Track 4's call 10 asked for, at the level of the documentation; S5 starts with the live check.
- Obsidian sync services and other cloud folders, beyond what reaches a linked folder on disk.

## Sources

Checked on the web on 2026-11-28.

- Notion, webhook event types and delivery (aggregation of `page.content_updated` within about a minute): https://developers.notion.com/reference/webhooks-events-delivery
- Notion, webhooks (verification token, `X-Notion-Signature`, events as signals): https://developers.notion.com/reference/webhooks
- Notion, request limits (180 requests a minute per connection on most plans, 600 on Business and Enterprise, 429 with Retry-After): https://developers.notion.com/reference/request-limits
- Notion, public integrations and authorization (the page picker; a parent shares its children; access and refresh tokens): https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview and https://developers.notion.com/guides/get-started/authorization
- Notion, retrieve a page as markdown: https://developers.notion.com/reference/retrieve-page-markdown
- Notion, page object (`last_edited_time`, rounded down to the minute): https://developers.notion.com/reference/page
- Google Drive, push notifications (file channels at most one day, changes channels at most a week, no automatic renewal): https://developers.google.com/workspace/drive/api/guides/push
- Google Drive, choosing scopes (`drive.file` non-sensitive and per file; `drive.readonly` restricted with a security assessment): https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Google Picker overview: https://developers.google.com/workspace/drive/picker/guides/overview
- Google Drive, export formats (`text/markdown` for Google Docs): https://developers.google.com/workspace/drive/api/guides/ref-export-formats
- Google Drive, quotas: https://developers.google.com/workspace/drive/api/guides/quotas
- Google Docs, usage limits (about 300 reads a minute per user per project): https://developers.google.com/workspace/docs/api/limits
- Google Workspace Events API, Drive events (subscriptions through Pub/Sub, up to seven days without resource data, generally available 18 May 2026): https://developers.google.com/workspace/events/guides/events-drive and https://developers.google.com/workspace/events/release-notes
- Claude Code, MCP (connectors set up in claude.ai load in Claude Code when signed in with that account): https://code.claude.com/docs/en/mcp
- Netlify, scheduled functions (thirty-second limit) and background functions (fifteen minutes): https://docs.netlify.com/build/functions/scheduled-functions/ and https://docs.netlify.com/build/functions/background-functions/
- The code read for "where things stand", on main at 83e384d: `plugins/gtm-base/lib/gtmbase/stale.py`, `drafting.py`, `adopt.py`, `base_reader.py`, `sources.py`, `folder_identity.py`, `ids.py`, `plugins/gtm-base/skills/stale-check/SKILL.md`, `plugins/gtm-base/skills/join/SKILL.md`, `web/src/lib/connector/seal.ts`, `web/src/lib/config.ts`

## Revision log

- 2026-11-29: written. Eleven decisions for Brandon, each with a recommendation. Nothing built.
