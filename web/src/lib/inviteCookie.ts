import { isDevelopment } from "./config";

// Carries an invitation link's code from /api/signup/invite, through GitHub's
// sign-in, to the sign-in callback that uses it. Readable only by the server,
// sent only to the sign-in routes, and gone after ten minutes or one sign-in.
export const INVITE_COOKIE = "gtmb_invite";
export const INVITE_COOKIE_PATH = "/api/auth";

export const inviteCookieOptions = {
  httpOnly: true,
  secure: !isDevelopment(),
  sameSite: "lax" as const,
  path: INVITE_COOKIE_PATH,
  maxAge: 10 * 60,
};
