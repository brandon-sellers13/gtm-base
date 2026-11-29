import Link from "next/link";
import { notFound } from "next/navigation";
import { CleanUrl } from "@/components/CleanUrl";
import { Header } from "@/components/Header";
import { isAdmin } from "@/lib/access";
import { fixedEntries, signupEnabled } from "@/lib/config";
import { currentSession } from "@/lib/session";
import { INVITATION_DAYS, NOTE_LIMIT, adminLists, recordedFixedIds } from "@/lib/signup";
import { approveAction, declineAction, removeAction, revokeAction } from "./actions";
import { CreateInvitation } from "./CreateInvitation";

// No title of its own: the 404 shown to anyone else must not name the page.

const NOTICES: Record<string, string> = {
  revoked: "The invitation is withdrawn. Its link no longer works.",
  approved: "The request is approved. That GitHub account can now sign in, and its request is removed from the list.",
  declined: "The request is declined and deleted, along with the email address and sentence it held.",
  removed: "That person is removed. Their access ended with their next click.",
  gone: "That item was already gone, so nothing changed.",
  "list-full": "The list of people let in through sign-up is full, so nobody was added.",
  failed: "That did not finish. Nothing was changed; please try again.",
};
const PROBLEMS = new Set(["gone", "list-full", "failed"]);

const day = (value: string | undefined) => (value ?? "").slice(0, 10);

const STATUS_WORDS = { open: "open", used: "used", revoked: "withdrawn", expired: "expired" } as const;

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const session = await currentSession();
  // Anyone else sees the same page as for an address that does not exist.
  if (!session || !(await isAdmin(session))) notFound();
  const { notice } = await searchParams;
  const enabled = signupEnabled();
  let lists: Awaited<ReturnType<typeof adminLists>> | null = null;
  try {
    lists = await adminLists();
  } catch {
    lists = null;
  }
  const fixed = [...fixedEntries().values()].sort((a, b) => a.login.localeCompare(b.login));
  let bound: Awaited<ReturnType<typeof recordedFixedIds>> | null = null;
  try {
    bound = await recordedFixedIds();
  } catch {
    bound = null;
  }

  return (
    <div>
      <Header session={session} />
      <CleanUrl />
      <main className="gb-page">
        <p className="gb-label-mono">
          <Link href="/" className="gb-link-quiet">
            <span aria-hidden="true">← </span>Home
          </Link>
        </p>
        <h1 className="gb-h2 mt-2">Sign-up</h1>
        <p className={`gb-notice mt-6 ${enabled ? "" : "attention"}`}>
          {enabled
            ? "Sign-up is switched on. Invitation links work and the request form shows on the signed-out home page."
            : "Sign-up is switched off. Invitation links and the request form are refused, and only the people on the server's fixed list (and the teammates on their bases) can sign in. You can still make invitations and read requests here; they take effect once SIGNUP_ENABLED is set to 1 on the server."}
        </p>

        {notice && NOTICES[notice] && (
          <p className={`gb-notice mt-6 ${PROBLEMS.has(notice) ? "problem" : ""}`} role="status">
            {NOTICES[notice]}
          </p>
        )}

        {lists === null ? (
          <p className="gb-notice problem mt-8">The sign-up lists could not be read just now. Reload the page to try again.</p>
        ) : (
          <>
            <h2 className="gb-heading gb-section">Make an invitation link</h2>
            <CreateInvitation days={INVITATION_DAYS} noteLimit={NOTE_LIMIT} />

            <h2 className="gb-heading gb-section">Invitations</h2>
            {lists.invitations.length === 0 ? (
              <p className="gb-empty">No invitations yet.</p>
            ) : (
              <ul className="gb-docs">
                {lists.invitations.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="font-bold break-words">{i.note || "An invitation with no note"}</span>
                      <span className="gb-meta">
                        made {day(i.createdAt)} by {i.by}
                        {i.status === "open" && `, works until ${day(i.expiresAt)}`}
                        {i.status === "used" && `, used ${day(i.usedAt)} by ${i.usedBy}`}
                        {i.burned && ", but their sign-in stopped before they were added, so make them a new link"}
                        {i.status === "revoked" && `, withdrawn ${day(i.revokedAt)}`}
                        {i.status === "expired" && `, ended ${day(i.expiresAt)}`}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className={`gb-tag ${i.status === "open" ? "ok" : ""}`}>{STATUS_WORDS[i.status]}</span>
                      {i.status === "open" && (
                        <form action={revokeAction}>
                          <input type="hidden" name="id" value={i.id} />
                          <button className="gb-btn small">Withdraw</button>
                        </form>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <h2 className="gb-heading gb-section">Requests for access</h2>
            <p className="gb-help mb-4">
              The username and email are as the person typed them. GitHub has not confirmed either, so check before you
              write to them. Approving lets that GitHub account sign in; declining deletes the request.
            </p>
            {lists.requests.length === 0 ? (
              <p className="gb-empty">No requests waiting.</p>
            ) : (
              <ul className="gb-docs">
                {lists.requests.map((r) => (
                  <li key={r.id} className="flex flex-col gap-3">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="font-bold break-all">{r.login}</span>
                      <span className="gb-meta break-all">
                        {r.email}, asked {day(r.at)}
                      </span>
                      {r.about && <span className="break-words text-[15px]">{r.about}</span>}
                    </span>
                    <span className="flex gap-3">
                      <form action={approveAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button className="gb-btn primary small">Approve</button>
                      </form>
                      <form action={declineAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button className="gb-btn small">Decline</button>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <h2 className="gb-heading gb-section">People let in through sign-up</h2>
            {lists.people.length === 0 ? (
              <p className="gb-empty">Nobody yet.</p>
            ) : (
              <ul className="gb-docs">
                {lists.people.map((p) => (
                  <li key={p.login} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="font-bold break-all">{p.login}</span>
                      <span className="gb-meta break-all">
                        {p.via === "invitation" ? "by invitation" : "by request"} on {day(p.addedAt)}
                        {p.email ? `, ${p.email}` : ""}
                        {p.note ? `, ${p.note}` : ""}
                      </span>
                    </span>
                    <form action={removeAction}>
                      <input type="hidden" name="login" value={p.login} />
                      <button className="gb-btn small">Remove</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            {!enabled && lists.people.length > 0 && (
              <p className="gb-help">While sign-up is switched off, the people on this list cannot sign in.</p>
            )}
          </>
        )}

        <h2 className="gb-heading gb-section">The server&apos;s fixed list</h2>
        <p className="gb-help mb-4">
          These people can always sign in and are the only ones who can open this page. The list is the
          ALLOWED_GITHUB_LOGINS setting on the server, so it changes there and not here. Each entry is matched by
          GitHub&apos;s numeric account id, because a username can be given up and taken by somebody else. An entry
          written as username:id uses that id. An entry written as a username alone is tied to the account that first
          signs in with it, and that account is shown here.
        </p>
        {!bound && (
          <p className="gb-notice problem mb-4">
            The record of which account each username is tied to could not be read just now, so it is not shown.
          </p>
        )}
        <ul className="gb-docs">
          {fixed.map((entry) => {
            const recorded = bound?.[entry.login];
            return (
              <li key={entry.login} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-bold break-all">{entry.login}</span>
                <span className="gb-meta">
                  {entry.id !== undefined
                    ? `account ${entry.id}, from the setting`
                    : recorded
                      ? `account ${recorded.id}, tied at its first sign-in on ${day(recorded.at)}`
                      : bound
                        ? "not tied to an account yet; the first sign-in with this username will be"
                        : "not shown"}
                </span>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
