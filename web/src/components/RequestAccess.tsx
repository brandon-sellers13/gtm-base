"use client";

import { useActionState } from "react";
import { type RequestState, requestAccessAction } from "@/app/actions";

const SAID: Record<NonNullable<RequestState>["outcome"], string> = {
  received: "Thank you. Your request is in, and we will write to you at the email address you gave.",
  closed: "Requests for access are not open yet. Please check back soon.",
  invalid: "Please enter a GitHub username, a work email address, and at most 280 characters about your team.",
  unchecked: "Your request could not be checked, so it was not sent. Please try again later.",
  limited: "Several requests have already come from your network today. Please try again tomorrow.",
  full: "We have more requests than we can read right now. Please try again in a few days.",
  failed: "Your request did not go through. Please try again.",
};

export function RequestAccess() {
  const [state, action, pending] = useActionState(requestAccessAction, null);
  if (state?.outcome === "received") {
    return (
      <p className="gb-notice mt-2 max-w-[640px]" role="status">
        {SAID.received}
      </p>
    );
  }
  return (
    <form action={action} className="gb-card mt-2 flex w-full max-w-[640px] flex-col gap-5 p-4 sm:p-6">
      <h2 className="gb-heading">Ask for access</h2>
      {state && (
        <p className="gb-notice problem" role="status">
          {SAID[state.outcome]}
        </p>
      )}
      <div>
        <label className="gb-field-label" htmlFor="login">
          Your GitHub username
        </label>
        <input id="login" name="login" required maxLength={40} autoComplete="username" className="gb-input" />
      </div>
      <div>
        <label className="gb-field-label" htmlFor="email">
          Your work email
        </label>
        <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" className="gb-input" />
      </div>
      <div>
        <label className="gb-field-label" htmlFor="about">
          One sentence about your team, if you like
        </label>
        <input id="about" name="about" maxLength={280} className="gb-input" />
      </div>
      {/* Left empty by people, who never see it. */}
      <div aria-hidden="true" className="hidden">
        <label htmlFor="website">Leave this empty</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <button className="gb-btn primary self-start" disabled={pending} aria-busy={pending}>
        {pending ? "Sending your request" : "Ask for access"}
      </button>
      <p className="gb-help mt-0">
        We keep your GitHub username, email and sentence to decide on your request and to write to you about GTM Base.
        If we decline, or have not decided within 90 days, we delete them. If we approve, we keep them until we remove
        your access. To limit abuse, we also keep a scrambled form of your network address for one day.
      </p>
    </form>
  );
}
