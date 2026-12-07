// Progress of the logged-in account (Authorization: Bearer <token> from /api/account).
//   GET  /api/sync[?v=N]   -> { v, state }, or { v, same: true } when the device already has version N
//   POST /api/sync { state } -> combines the device's progress with the account's; returns { v, state }
// 401 { error: "logged-out" } when the token is unknown (logged out, or the account was removed).
import { bearer, tokenHash } from "../lib/auth.js";
import { clientAddress, json, readJson, saveMerged } from "../lib/http.js";
import { validate } from "../lib/progress.js";
import { getStore } from "../lib/store.js";

const WRITES_PER_IP_HOUR = 3000; // a whole class studying behind one school network fits

async function account(request, store) {
  const token = bearer(request);
  if (!token) return null;
  const hash = tokenHash(token);
  const id = await store.getToken(hash);
  return id ? { id, hash } : null;
}

export async function readSync(request, store) {
  if (!store) return json({ error: "not-configured" }, 503);
  const who = await account(request, store);
  if (!who) return json({ error: "logged-out" }, 401);
  const acct = await store.getAccount(who.id);
  if (!acct) return json({ error: "logged-out" }, 401);
  if (new URL(request.url).searchParams.get("v") === acct.v) return json({ v: acct.v, same: true });
  return json({ v: acct.v, state: JSON.parse(acct.data) });
}

export async function writeSync(request, store) {
  if (!store) return json({ error: "not-configured" }, 503);
  const who = await account(request, store);
  if (!who) return json({ error: "logged-out" }, 401);
  const body = await readJson(request);
  let state;
  try { state = validate(body && body.state); } catch (e) { return json({ error: "bad-request" }, 400); }
  if ((await store.hit(`w:${clientAddress(request)}`, 3600)) > WRITES_PER_IP_HOUR) return json({ error: "slow-down" }, 429);
  const saved = await saveMerged(store, who.id, state);
  if (!saved) return json({ error: "logged-out" }, 401);
  await store.touchToken(who.hash);
  return json(saved);
}

export const GET = request => readSync(request, getStore());
export const POST = request => writeSync(request, getStore());
