import "server-only";
import { allowedLogins } from "./config";
import { listInstallations } from "./github";
import { type GitHubAccount, admitSignupPerson, isSignupPerson, redeemInvitation, signupLogins } from "./signup";
import { allowedBaseOwner } from "./team";

// Who may use GTM Base at all. The web app's sign-in and the connector's
// sign-in both call this, so the two can never let in different people.
//
// Invite-only, extended to teams: a login on the server's fixed list, a GitHub
// account let in through sign-up (only while SIGNUP_ENABLED is on), or someone
// who can reach a base kept on either kind of allowed person's account. That
// person is the teammate's anchor, and the teammate stays in only while the
// anchor is still allowed.

// Who is asking, as a session or a connector grant carries it.
export type Who = { login: string; id?: number; team?: boolean; anchor?: string | null };

// `invitation` is an invitation link's code, passed only by the web app's
// sign-in. A valid one is used up and adds the account to the sign-up list,
// which both sign-ins then read.
export async function signInDecision(
  token: string,
  account: GitHubAccount,
  invitation?: string | null,
): Promise<{ allowed: boolean; team: boolean; anchor?: string; invited?: boolean }> {
  const fixed = allowedLogins();
  if (fixed.has(account.login.toLowerCase())) return { allowed: true, team: false };
  if (await admitSignupPerson(account)) return { allowed: true, team: false };
  if (invitation && (await redeemInvitation(invitation, account))) return { allowed: true, team: false, invited: true };
  const allowed = new Set([...fixed, ...(await signupLogins())]);
  const anchor = await allowedBaseOwner(token, await listInstallations(token), allowed);
  return anchor ? { allowed: true, team: true, anchor } : { allowed: false, team: false };
}

// Checked on every request after sign-in, and on every connector refresh.
// Taking a login off the fixed list, removing an account on the admin page, or
// switching sign-up off ends its access at once, and the access of every
// teammate anchored to it. A teammate with no anchor is refused.
export async function stillAllowed(who: Who): Promise<boolean> {
  if (who.team) return !!who.anchor && (await loginAllowed(who.anchor));
  if (allowedLogins().has(who.login.toLowerCase())) return true;
  return isSignupPerson(who.id);
}

async function loginAllowed(login: string): Promise<boolean> {
  const key = login.toLowerCase();
  return allowedLogins().has(key) || (await signupLogins()).has(key);
}

// The admin page (invitations, requests and the sign-up list) is open only to
// logins on the server's fixed list, never to someone let in through sign-up.
export function isAdmin(login: string, team: boolean | undefined): boolean {
  return !team && allowedLogins().has(login.toLowerCase());
}
