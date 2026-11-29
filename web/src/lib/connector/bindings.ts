import "server-only";
import { keyedHash } from "./config";
import { ensure, smallStore } from "./store";

// One base per conversation. The first base a conversation uses is bound to it,
// and any other base is refused there. The store holds only that binding: the
// key is a keyed hash of the product, its conversation id and the GitHub login,
// so no product's raw conversation id is ever stored, and two people can never
// share a key.

// "signin" is a product that names no conversation: its whole sign-in counts as one.
export type Conversation = { product: "anthropic" | "openai" | "signin"; id: string };

const ID = /^[\x21-\x7e]{1,200}$/; // printable, no spaces, bounded

// Claude sends `com.anthropic/session` and ChatGPT `openai/session` in each tool
// call's _meta (seen in the S0 spike). A product that sends neither (Kimi Code,
// Google Antigravity) is held to one base for its whole sign-in: the sign-in's
// refresh chain, which outlives every token refresh and ends only when the
// person signs in again. The MCP session id is never used: it names a
// connection, not a conversation, and Kimi Code opens a new connection for
// every tool call, so it would let one conversation reach two bases.
export function conversationFrom(meta: Record<string, unknown> | undefined, signIn: string): Conversation {
  const anthropic = meta?.["com.anthropic/session"];
  if (typeof anthropic === "string" && ID.test(anthropic)) return { product: "anthropic", id: anthropic };
  const openai = meta?.["openai/session"];
  if (typeof openai === "string" && ID.test(openai)) return { product: "openai", id: openai };
  return { product: "signin", id: signIn };
}

// A conversation's record starts unbound (base null) the first time it calls,
// so every later read finds an entry (see `ensure` in store.ts). Binding then
// replaces the unbound record only if nobody changed it in between.
type Binding = { base: string | null; product: Conversation["product"]; at: string };

const keyOf = (conversation: Conversation, login: string) =>
  `conversation/${keyedHash("binding", `${conversation.product}\n${conversation.id}\n${login.toLowerCase()}`)}`;

const recordOf = (conversation: Conversation, login: string) =>
  ensure<Binding>(smallStore("connector-bindings"), keyOf(conversation, login), {
    base: null,
    product: conversation.product,
    at: new Date().toISOString(),
  });

export async function boundBase(conversation: Conversation, login: string): Promise<string | null> {
  return (await recordOf(conversation, login)).data.base;
}

// Bases compare without regard to case, as GitHub's owner and repository names do.
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function bindOrCheck(
  conversation: Conversation,
  login: string,
  base: string,
): Promise<{ ok: true; first: boolean } | { ok: false; bound: string }> {
  const store = smallStore("connector-bindings");
  const key = keyOf(conversation, login);
  const found = await recordOf(conversation, login);
  if (found.data.base) return same(found.data.base, base) ? { ok: true, first: false } : { ok: false, bound: found.data.base };
  const bound: Binding = { base, product: conversation.product, at: new Date().toISOString() };
  if (await store.replace(key, bound, found.etag)) return { ok: true, first: true };
  // A call running alongside this one bound the conversation first.
  const winner = await store.read<Binding>(key);
  if (!winner?.data.base) return { ok: false, bound: "another base" };
  return same(winner.data.base, base) ? { ok: true, first: false } : { ok: false, bound: winner.data.base };
}
