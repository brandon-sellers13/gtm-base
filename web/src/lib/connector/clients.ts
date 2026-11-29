import "server-only";

// Which products may register, by the return address they register with.
// Claude and ChatGPT's addresses are from their docs and were used in the
// spike. Programs on the person's own computer sign in through a loopback
// address on any port (RFC 8252): Claude Code, and Kimi Code, whose MCP library
// (fastmcp) registers http://localhost:<free port>/callback. Google Antigravity
// signs in through its own page, which shows the person a code to paste back
// into Antigravity; the address is the only one in Antigravity's published
// client document (https://antigravity.google/oauth/client-metadata.json).

const PRODUCTS: { pattern: RegExp; where: string }[] = [
  { pattern: /^https:\/\/claude\.ai\/api\/mcp\/auth_callback$/, where: "claude.ai" },
  { pattern: /^https:\/\/claude\.com\/api\/mcp\/auth_callback$/, where: "claude.com" },
  { pattern: /^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/, where: "chatgpt.com" },
  { pattern: /^https:\/\/antigravity\.google\/oauth-callback$/, where: "antigravity.google" },
  { pattern: /^http:\/\/localhost:\d{1,5}\/callback$/, where: "a program on this computer" },
  { pattern: /^http:\/\/127\.0\.0\.1:\d{1,5}\/callback$/, where: "a program on this computer" },
];

export const returnAddressAllowed = (uri: string) => PRODUCTS.some((p) => p.pattern.test(uri));

// Where an answer goes, in words a person can check on the consent page.
export const returnDestination = (uri: string) => PRODUCTS.find((p) => p.pattern.test(uri))?.where ?? "an unknown place";

export type Client = { r: string[]; n: string };
