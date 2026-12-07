import { createHash, randomBytes } from "node:crypto";

// IDs: 1-20 characters, lowercase letters, digits, dot, dash or underscore, starting and ending
// with a letter or digit. Typing is forgiving about case and surrounding spaces.
export const normId = raw => String(raw || "").normalize("NFKC").trim().toLowerCase();
export const isId = id => /^[a-z0-9](?:[a-z0-9._-]{0,18}[a-z0-9])?$/.test(id);

// A device keeps a random token after logging in; the server stores only its SHA-256.
export const newToken = () => randomBytes(32).toString("base64url");
export const tokenHash = token => createHash("sha256").update(token).digest("hex");
export function bearer(request) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("authorization") || "");
  return m ? m[1] : null;
}
