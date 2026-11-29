import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/Header";
import { githubApp, signupEnabled } from "@/lib/config";
import { currentSession } from "@/lib/session";
import { AcceptInvitation } from "./AcceptInvitation";

// Where an invitation link lands. The link's code sits after the # in the
// address, which browsers never send to a server, so it reaches GTM Base only
// when the person presses the button.

export const metadata: Metadata = { title: "Your invitation to GTM Base", referrer: "no-referrer" };

export default async function JoinPage() {
  const session = githubApp() ? await currentSession() : null;
  return (
    <div className="flex min-h-screen flex-col">
      <Header session={session} />
      <main className="gb-page flex-1">
        <h1 className="gb-h2">Your invitation to GTM Base</h1>
        {!signupEnabled() || !githubApp() ? (
          <p className="gb-notice mt-8" role="status">
            Sign-up for GTM Base is not open yet, so this invitation link cannot be used right now. Please try it again
            once you hear that sign-up has opened.
          </p>
        ) : session ? (
          <p className="gb-lede mt-5">
            You are already signed in to GTM Base as {session.login}, so you do not need this invitation.{" "}
            <Link href="/" className="gb-link">
              Go to your bases
            </Link>
            .
          </p>
        ) : (
          <AcceptInvitation />
        )}
      </main>
    </div>
  );
}
