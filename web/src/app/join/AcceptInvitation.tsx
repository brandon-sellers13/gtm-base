"use client";

import { useEffect, useState } from "react";

// Reads the invitation code from after the # in the address, takes it out of
// the address so it does not stay in the browser's history, and posts it with
// the button.
export function AcceptInvitation() {
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    const found = window.location.hash.slice(1);
    // Reading the address can only happen in the browser, after the page loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCode(found);
    if (found) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (code === null) return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {
    return (
      <p className="gb-notice problem mt-8" role="status">
        This link is missing part of its invitation code. Please open the whole link you were sent, or ask for a new one.
      </p>
    );
  }
  return (
    <>
      <p className="gb-lede mt-5">
        You have been invited to use GTM Base. Sign in with the GitHub account you want to use it with, and the
        invitation is yours. Each invitation works once.
      </p>
      <form action="/api/signup/invite" method="post" className="mt-8">
        <input type="hidden" name="code" value={code} />
        <button className="gb-btn primary">Sign in with GitHub to accept</button>
      </form>
    </>
  );
}
