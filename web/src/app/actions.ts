"use server";

import { headers } from "next/headers";
import { clientAddress, submitRequest } from "@/lib/signup";

// The request for access on the signed-out home page. Next checks that a
// server action comes from this site's own pages.

export type RequestState = {
  outcome: "received" | "closed" | "invalid" | "unchecked" | "limited" | "full" | "failed";
} | null;

export async function requestAccessAction(_previous: RequestState, formData: FormData): Promise<RequestState> {
  const field = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value.slice(0, 2000) : "";
  };
  const list = await headers();
  const address = clientAddress((name) => list.get(name));
  try {
    const outcome = await submitRequest({
      login: field("login"),
      email: field("email"),
      about: field("about"),
      trap: field("website"),
      address,
    });
    return { outcome };
  } catch {
    return { outcome: "failed" };
  }
}
