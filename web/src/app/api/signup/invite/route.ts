import { NextResponse } from "next/server";
import { appUrl, githubApp, signupEnabled } from "@/lib/config";
import { INVITE_COOKIE, inviteCookieOptions } from "@/lib/inviteCookie";
import { invitationUsable } from "@/lib/signup";

// The invitation page's button posts the link's code here. A usable code is
// kept in a short cookie for the sign-in callback, and the person is sent to
// sign in with GitHub. The code arrives in the form body, never in an address,
// so it stays out of logs and browser history.

const home = (notice: string) => NextResponse.redirect(new URL(`/?notice=${notice}`, appUrl()), 303);

export async function POST(request: Request) {
  // Only this site's own invitation page may post here.
  if (request.headers.get("origin") !== new URL(appUrl()).origin) {
    return new Response("This request did not come from GTM Base.", { status: 403 });
  }
  if (!signupEnabled() || !githubApp()) return home("signup-closed");
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) return home("invitation-unusable");
  const raw = await request.text();
  if (raw.length > 512) return home("invitation-unusable");
  const code = new URLSearchParams(raw).get("code") ?? "";
  let usable = false;
  try {
    usable = await invitationUsable(code);
  } catch {
    return home("sign-in-failed");
  }
  if (!usable) return home("invitation-unusable");
  const response = NextResponse.redirect(new URL("/api/auth/login", appUrl()), 303);
  response.cookies.set(INVITE_COOKIE, code, inviteCookieOptions);
  return response;
}
