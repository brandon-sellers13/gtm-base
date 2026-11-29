"use server";

import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/access";
import { appUrl } from "@/lib/config";
import { currentSession } from "@/lib/session";
import {
  SignupError,
  approveRequest,
  createInvitation,
  declineRequest,
  removePerson,
  revokeInvitation,
} from "@/lib/signup";
import { validUsername } from "@/lib/team";

// Every action works out again, from the session, that the person is on the
// server's fixed list. Next checks that a server action comes from this site.

async function admin() {
  const session = await currentSession();
  if (!session || !isAdmin(session.login, session.team)) redirect("/");
  return session;
}

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value.slice(0, 200) : "";
};

export type CreatedInvitation = { link: string; expiresAt: string } | { problem: string } | null;

// The link is returned to this one page view and is never stored or shown again.
export async function createInvitationAction(_previous: CreatedInvitation, formData: FormData): Promise<CreatedInvitation> {
  const session = await admin();
  try {
    const { code, expiresAt } = await createInvitation({
      days: Number(field(formData, "days")),
      note: field(formData, "note"),
      by: session.login,
    });
    return { link: `${appUrl()}/join#${code}`, expiresAt };
  } catch (error) {
    if (error instanceof SignupError && error.code === "too-many-invitations") {
      return { problem: "There are already 100 open invitations. Withdraw some before making more." };
    }
    if (error instanceof SignupError && error.code === "bad-days") {
      return { problem: "Please choose how long the invitation lasts." };
    }
    return { problem: "The invitation was not made. Please try again." };
  }
}

async function run(work: () => Promise<void>, done: string): Promise<never> {
  let outcome = done;
  try {
    await work();
  } catch (error) {
    outcome = error instanceof SignupError ? error.code : "failed";
  }
  redirect(`/admin?notice=${outcome}`);
}

export async function revokeAction(formData: FormData) {
  await admin();
  await run(() => revokeInvitation(field(formData, "id")), "revoked");
}

export async function approveAction(formData: FormData) {
  const session = await admin();
  await run(() => approveRequest(field(formData, "id"), session.login), "approved");
}

export async function declineAction(formData: FormData) {
  await admin();
  await run(() => declineRequest(field(formData, "id")), "declined");
}

export async function removeAction(formData: FormData) {
  await admin();
  const login = field(formData, "login");
  await run(async () => {
    if (!validUsername(login)) throw new SignupError("gone");
    await removePerson(login);
  }, "removed");
}
