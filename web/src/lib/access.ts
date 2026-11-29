import "server-only";
import { allowedLogins, fixedEntries } from "./config";
import { listInstallations } from "./github";
import {
  type GitHubAccount,
  admitSignupPerson,
  bindFixedLogin,
  isSignupPerson,
  recordedFixedIds,
  redeemInvitation,
  signupIds,
  signupLogins,
} from "./signup";
import { allowedBaseOwner } from "./team";

// Who may use GTM Base at all. The web app's sign-in and the connector's
// sign-in both call this, so the two can never let in different people.
//
// Invite-only, extended to teams: an account on the server's fixed list, a
// GitHub account let in through sign-up (only while SIGNUP_ENABLED is on), or
// someone who can reach a base kept on either kind of allowed person's account.
// That person is the teammate's anchor, and the teammate stays in only while
// the anchor is still allowed.
//
// Everyone is matched by GitHub's numeric account id, never by username alone,
// because a username can be given up and taken by a stranger. A fixed-list
// entry carries its id in the setting (`login:12345`), or is bound to the
// account that first signs in with it (or, for an organization that never
// signs in, the account a teammate first reaches a base through).

// Who is asking, as a session or a connector grant carries it.
export type Who = { login: string; id?: number; team?: boolean; anchor?: string | null; anchorId?: number | null };

const validId = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;

// At sign-in: whether this account is the one its fixed-list entry stands for.
// An entry not bound to an account yet is bound to this one now. When the
// store cannot be read, an entry with no id in the setting lets nobody in, so
// a username taken over is never let in on a guess.
async function fixedAccountAtSignIn(account: GitHubAccount): Promise<boolean> {
  const entry = fixedEntries().get(account.login.toLowerCase());
  if (!entry || !validId(account.id)) return false;
  if (entry.id !== undefined) return entry.id === account.id;
  try {
    return (await bindFixedLogin(entry.login, account.id)) !== "differs";
  } catch {
    return false;
  }
}

// On every request: whether a session or grant still stands for its
// fixed-list entry's account. One made before ids were checked is bound now
// to the account it carries, so nobody already signed in is shut out by the
// move, and one carrying no id at all is let through only for an entry with
// no id in the setting, as before.
async function fixedAccountStill(who: Who): Promise<boolean> {
  const entry = fixedEntries().get(who.login.toLowerCase());
  if (!entry) return false;
  if (entry.id !== undefined) return who.id === entry.id;
  if (!validId(who.id)) return true;
  let bound: number | undefined;
  try {
    bound = (await recordedFixedIds())[entry.login]?.id;
  } catch {
    // The store cannot be read. This session was checked against it at sign-in.
    return true;
  }
  if (bound !== undefined) return who.id === bound;
  try {
    return (await bindFixedLogin(entry.login, who.id)) !== "differs";
  } catch {
    return true;
  }
}

// The account ids the fixed list stands for: those in the setting and those
// recorded. Null when the record cannot be read.
async function fixedIds(): Promise<{ ids: Set<number>; unbound: Set<string> } | null> {
  const entries = [...fixedEntries().values()];
  let recorded: Awaited<ReturnType<typeof recordedFixedIds>>;
  try {
    recorded = await recordedFixedIds();
  } catch {
    return null;
  }
  const ids = new Set<number>();
  const unbound = new Set<string>();
  for (const entry of entries) {
    const id = entry.id ?? recorded[entry.login]?.id;
    if (id !== undefined) ids.add(id);
    else unbound.add(entry.login);
  }
  return { ids, unbound };
}

// `invitation` is an invitation link's code, passed only by the web app's
// sign-in. A valid one is used up and adds the account to the sign-up list,
// which both sign-ins then read.
export async function signInDecision(
  token: string,
  account: GitHubAccount,
  invitation?: string | null,
): Promise<{ allowed: boolean; team: boolean; anchor?: string; anchorId?: number; invited?: boolean }> {
  if (await fixedAccountAtSignIn(account)) return { allowed: true, team: false };
  if (await admitSignupPerson(account)) return { allowed: true, team: false };
  if (invitation && (await redeemInvitation(invitation, account))) return { allowed: true, team: false, invited: true };

  // A teammate: someone who reaches a base kept on an allowed account. The
  // account is matched by its id. A fixed-list entry not bound to an account
  // yet (an organization, say) is matched by name once, and bound to that
  // account now.
  const fixed = await fixedIds();
  if (!fixed) return { allowed: false, team: false };
  const ids = new Set([...fixed.ids, ...(await signupIds())]);
  const anchor = await allowedBaseOwner(
    token,
    await listInstallations(token),
    (owner) => ids.has(owner.id) || fixed.unbound.has(owner.login.toLowerCase()),
  );
  if (!anchor) return { allowed: false, team: false };
  if (!ids.has(anchor.id)) {
    let outcome: "bound" | "same" | "differs";
    try {
      outcome = await bindFixedLogin(anchor.login, anchor.id);
    } catch {
      return { allowed: false, team: false };
    }
    if (outcome === "differs") return { allowed: false, team: false };
  }
  return { allowed: true, team: true, anchor: anchor.login.toLowerCase(), anchorId: anchor.id };
}

// Checked on every request after sign-in, and on every connector refresh.
// Taking a login off the fixed list, removing an account on the admin page, or
// switching sign-up off ends its access at once, and the access of every
// teammate anchored to it. A teammate with no anchor is refused.
export async function stillAllowed(who: Who): Promise<boolean> {
  if (who.team) {
    if (!who.anchor) return false;
    // Signed in before anchors carried an id: read by name, as then.
    if (!validId(who.anchorId)) return loginAllowed(who.anchor);
    return anchorAllowed(who.anchorId);
  }
  if (await fixedAccountStill(who)) return true;
  return isSignupPerson(who.id);
}

async function anchorAllowed(id: number): Promise<boolean> {
  const fixed = await fixedIds();
  if (fixed?.ids.has(id)) return true;
  return (await signupIds()).has(id);
}

async function loginAllowed(login: string): Promise<boolean> {
  const key = login.toLowerCase();
  return allowedLogins().has(key) || (await signupLogins()).has(key);
}

// The admin page (invitations, requests and the sign-up list) is open only to
// the accounts on the server's fixed list, never to someone let in through
// sign-up, and never to somebody whose username merely matches an entry.
export async function isAdmin(who: Who): Promise<boolean> {
  return !who.team && (await fixedAccountStill(who));
}
