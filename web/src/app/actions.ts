"use server";

import { headers } from "next/headers";
import { submitRequest } from "@/lib/signup";

// The request for access on the signed-out home page. Next checks that a
// server action comes from this site's own pages.

export type RequestState = { outcome: "received" | "closed" | "invalid" | "limited" | "full" | "failed" } | null;

export async function requestAccessAction(_previous: RequestState, formData: FormData): Promise<RequestState> {
  const field = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value.slice(0, 2000) : "";
  };
  const list = await headers();
  // Netlify names the connecting address in its own header.
  const address =
    list.get("x-nf-client-connection-ip") ?? list.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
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
