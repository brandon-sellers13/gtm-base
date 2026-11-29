// Every setting the app reads from its environment, in one place.
// Values come from web/.env.local in development and from Vercel in production.
// Nothing here is ever logged or sent to the browser.

export type GitHubAppConfig = {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
};

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function isDevelopment(): boolean {
  return process.env.NODE_ENV !== "production";
}

// The GitHub App, or null when it has not been registered yet.
export function githubApp(): GitHubAppConfig | null {
  const appId = process.env.GITHUB_APP_ID;
  const slug = process.env.GITHUB_APP_SLUG;
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET;
  // The app's private key is kept on this computer (GitHub shows it only once) but
  // nothing in the app uses it, so the running app neither needs nor holds it.
  if (!appId || !slug || !clientId || !clientSecret) return null;
  return {
    appId,
    slug,
    clientId,
    clientSecret,
  };
}

export function sessionSecret(): Uint8Array {
  const raw = process.env.SESSION_SECRET;
  if (!raw) throw new Error("SESSION_SECRET is not set.");
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new Error("SESSION_SECRET must be 32 bytes, base64 encoded.");
  return new Uint8Array(bytes);
}

// Version one is invite-only. An empty list lets nobody in, rather than everybody.
//
// Each entry is a GitHub username, or a username with GitHub's numeric account
// id after a colon (`brandon-sellers13:266876295`). A username can be given up
// and taken by a stranger; an id never moves. An entry with an id matches only
// that account. An entry without one is bound to the account that first signs
// in with it, recorded in the sign-up store (access.ts). An entry whose id is
// not a whole number is left out, so a typo never lets somebody in.
export type FixedEntry = { login: string; id?: number };

export function fixedEntries(): Map<string, FixedEntry> {
  const entries = new Map<string, FixedEntry>();
  for (const raw of (process.env.ALLOWED_GITHUB_LOGINS ?? "").split(",")) {
    const [name, id, extra] = raw.split(":").map((part) => part.trim());
    const login = (name ?? "").toLowerCase();
    if (!login || extra !== undefined) continue;
    if (id === undefined) {
      entries.set(login, { login });
      continue;
    }
    if (!/^[1-9][0-9]{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) continue;
    entries.set(login, { login, id: Number(id) });
  }
  return entries;
}

export function allowedLogins(): Set<string> {
  return new Set(fixedEntries().keys());
}

// Sign-up (invitation links and the request form) is switched off unless this
// is exactly "1". While it is off, only the fixed list above and the teammates
// it reaches get in, exactly as before sign-up existed, and the people let in
// through sign-up are not consulted at all.
export function signupEnabled(): boolean {
  return process.env.SIGNUP_ENABLED === "1";
}
