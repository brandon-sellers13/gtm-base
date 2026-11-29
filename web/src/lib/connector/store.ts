import "server-only";
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { isDevelopment } from "../config";

// The connector's two small stores, both Netlify Blobs that last across deploys,
// every read and write strongly consistent:
//
// - "connector-bindings": which base each conversation is bound to (the store
//   Brandon approved on 2026-11-26). Never documents, tokens or conversation content.
// - "connector-grants": random ids and counters that make sign-in codes single
//   use and let a reused refresh token end its chain (approved the same day).
//   Never a token.
// - "signup": the web app's sign-up lists (people let in through sign-up,
//   invitations held only as hashes, and requests for access). See
//   src/lib/signup.ts. Never a token or an invitation code.
//
// On a developer's computer (`next dev`, off Netlify) a store held in memory
// stands in, with the same first-write-wins rules, so the checks can run locally.

export type StoreName = "connector-bindings" | "connector-grants" | "signup";

export type Entry<T> = { data: T; etag: string };

export interface SmallStore {
  // Reads an entry that exists. Never call it for a key that may be missing:
  // on Netlify a strongly consistent read of a missing key is retried for about
  // 25 seconds before it answers (seen on 2026-11-26), so callers use `ensure`.
  read<T>(key: string): Promise<Entry<T> | null>;
  // Writes only when nothing is there yet; false when something already was.
  create(key: string, value: unknown): Promise<boolean>;
  // Writes only when the entry is still the one read. Returns the new entry's
  // ETag, or null when the entry had changed and nothing was written.
  replace(key: string, value: unknown, etag: string): Promise<string | null>;
  // Writes whatever is there. Used only for a mark that must always land.
  put(key: string, value: unknown): Promise<void>;
  // The keys that start with `prefix`, and deleting one. Used only to drop
  // sign-up's rate entries from earlier days.
  keys(prefix: string): Promise<string[]>;
  remove(key: string): Promise<void>;
}

// Creates the entry with `initial` unless it exists, then reads it, so no read
// ever asks for a missing key. `created` says whether this call made it.
export async function ensure<T>(store: SmallStore, key: string, initial: T): Promise<Entry<T> & { created: boolean }> {
  const created = await store.create(key, initial);
  const found = await store.read<T>(key);
  if (!found) throw new Error("The connector's store did not keep an entry it just wrote.");
  return { ...found, created };
}

// No store call may hold a request for long: a stuck call fails instead.
const LIMIT_MS = 8000;
function limited<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The connector's store did not answer in time.")), LIMIT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function blobs(name: StoreName): SmallStore {
  const store = getStore({ name, consistency: "strong" });
  return {
    async read<T>(key: string) {
      const found = await limited(store.getWithMetadata(key, { type: "json", consistency: "strong" }));
      return found && found.etag ? { data: found.data as T, etag: found.etag } : null;
    },
    async create(key, value) {
      return (await limited(store.setJSON(key, value, { onlyIfNew: true }))).modified;
    },
    async replace(key, value, etag) {
      const written = await limited(store.setJSON(key, value, { onlyIfMatch: etag }));
      return written.modified ? (written.etag ?? null) : null;
    },
    async put(key, value) {
      await limited(store.setJSON(key, value));
    },
    async keys(prefix) {
      return (await limited(store.list({ prefix }))).blobs.map((b) => b.key);
    },
    async remove(key) {
      await limited(store.delete(key));
    },
  };
}

// One map for the whole process, so route handlers, pages and server actions
// see the same entries under `next dev` even when each has its own module copy.
const shared = globalThis as typeof globalThis & { __gtmbSmallStore?: Map<string, { data: unknown; etag: string }> };
const memory = (shared.__gtmbSmallStore ??= new Map());

function inMemory(name: StoreName): SmallStore {
  const k = (key: string) => `${name}/${key}`;
  return {
    async read<T>(key: string) {
      const found = memory.get(k(key));
      return found ? { data: structuredClone(found.data) as T, etag: found.etag } : null;
    },
    async create(key, value) {
      if (memory.has(k(key))) return false;
      memory.set(k(key), { data: structuredClone(value), etag: randomUUID() });
      return true;
    },
    async replace(key, value, etag) {
      const found = memory.get(k(key));
      if (!found || found.etag !== etag) return null;
      const next = randomUUID();
      memory.set(k(key), { data: structuredClone(value), etag: next });
      return next;
    },
    async put(key, value) {
      memory.set(k(key), { data: structuredClone(value), etag: randomUUID() });
    },
    async keys(prefix) {
      return [...memory.keys()].filter((key) => key.startsWith(k(prefix))).map((key) => key.slice(name.length + 1));
    },
    async remove(key) {
      memory.delete(k(key));
    },
  };
}

// Netlify sets NETLIFY on its builds and SITE_ID in its functions.
const onNetlify = () => !!(process.env.NETLIFY || process.env.SITE_ID || process.env.NETLIFY_BLOBS_CONTEXT);

export function smallStore(name: StoreName): SmallStore {
  if (!onNetlify() && isDevelopment()) return inMemory(name);
  return blobs(name);
}
