import "server-only";
import { allowedLogins } from "./config";
import { listInstallations } from "./github";
import { onSignupList, redeemInvitation, signupLogins } from "./signup";
import { reachesAllowedBase } from "./team";

// Who may use GTM Base at all. The web app's sign-in and the connector's
// sign-in both call this, so the two can never let in different people.
//
// Invite-only, extended to teams: a login on the server's fixed list, a login
// let in through sign-up (only while SIGNUP_ENABLED is on), or someone who can
// reach a base kept on either kind of allowed person's account.
//
// `invitation` is an invitation link's code, passed only by the web app's
// sign-in. A valid one is used up and adds the login to the sign-up list,
// which both sign-ins then read.
export async function signInDecision(
  token: string,
  login: string,
  invitation?: string | null,
): Promise<{ allowed: boolean; team: boolean; invited?: boolean }> {
  const key = login.toLowerCase();
  const fixed = allowedLogins();
  if (fixed.has(key)) return { allowed: true, team: false };
  const joined = await signupLogins();
  if (joined.has(key)) return { allowed: true, team: false };
  if (invitation && (await redeemInvitation(invitation, login))) return { allowed: true, team: false, invited: true };
  const team = await reachesAllowedBase(token, await listInstallations(token), new Set([...fixed, ...joined]));
  return { allowed: team, team };
}

// Checked on every request after sign-in. Taking a login off the fixed list,
// removing it on the admin page, or switching sign-up off ends its access at
// once. A teammate let in at sign-in stays in; if their access to the base is
// removed, GitHub itself stops showing it to them.
export async function stillAllowed(login: string, team: boolean | undefined): Promise<boolean> {
  if (team) return true;
  if (allowedLogins().has(login.toLowerCase())) return true;
  return onSignupList(login);
}

// The admin page (invitations, requests and the sign-up list) is open only to
// logins on the server's fixed list, never to someone let in through sign-up.
export function isAdmin(login: string, team: boolean | undefined): boolean {
  return !team && allowedLogins().has(login.toLowerCase());
}
