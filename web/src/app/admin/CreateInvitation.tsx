"use client";

import { useActionState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { type CreatedInvitation, createInvitationAction } from "./actions";

export function CreateInvitation({ days, noteLimit }: { days: readonly number[]; noteLimit: number }) {
  const [state, action, pending] = useActionState<CreatedInvitation, FormData>(createInvitationAction, null);
  return (
    <form action={action} className="gb-card flex flex-col gap-5 p-4 sm:p-6">
      {state && "link" in state && (
        <div className="gb-notice attention" role="status">
          <p className="font-bold">
            Here is the invitation link. Copy it now, because GTM Base keeps only a fingerprint of it and cannot show it
            again. It works once, until {state.expiresAt.slice(0, 16).replace("T", " at ")} UTC.
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all bg-surface px-3 py-2 font-mono text-[13px]">{state.link}</code>
            <CopyButton text={state.link} label="Copy the link" />
          </div>
        </div>
      )}
      {state && "problem" in state && (
        <p className="gb-notice problem" role="status">
          {state.problem}
        </p>
      )}
      <div>
        <label className="gb-field-label" htmlFor="note">
          Who it is for, so you remember (optional)
        </label>
        <input id="note" name="note" maxLength={noteLimit} className="gb-input" />
      </div>
      <div>
        <label className="gb-field-label" htmlFor="days">
          How long the link works
        </label>
        <select id="days" name="days" defaultValue="7" className="gb-input">
          {days.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? "One day" : `${d} days`}
            </option>
          ))}
        </select>
      </div>
      <button className="gb-btn primary self-start" disabled={pending} aria-busy={pending}>
        {pending ? "Making the link" : "Make an invitation link"}
      </button>
    </form>
  );
}
