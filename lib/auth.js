import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1 };

// IDs: 3-20 characters, lowercase letters, digits, dot, dash or underscore, starting and ending
// with a letter or digit. Typing is forgiving about case and surrounding spaces.
export const normId = raw => String(raw || "").normalize("NFKC").trim().toLowerCase();
export const isId = id => /^[a-z0-9](?:[a-z0-9._-]{1,18})[a-z0-9]$/.test(id);
export const isPin = pin => /^\d{4}$/.test(pin);

// PINs are stored only as a salted scrypt hash: "s1$salt$hash".
export async function hashPin(pin) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(pin, salt, 32, SCRYPT);
  return `s1$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}
export async function checkPin(pin, stored) {
  const [tag, salt, hash] = String(stored || "").split("$");
  if (tag !== "s1" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await scryptAsync(pin, Buffer.from(salt, "base64url"), want.length, SCRYPT);
  return want.length === got.length && timingSafeEqual(want, got);
}

// A device keeps a random token after logging in; the server stores only its SHA-256.
export const newToken = () => randomBytes(32).toString("base64url");
export const tokenHash = token => createHash("sha256").update(token).digest("hex");
export function bearer(request) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get("authorization") || "");
  return m ? m[1] : null;
}
