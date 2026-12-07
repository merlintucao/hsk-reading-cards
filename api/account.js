// Accounts: an ID and a 4-digit PIN.
//   POST /api/account { action: "create", id, pin, state }  -> { id, token, v, state }   (409 if the ID is taken)
//   POST /api/account { action: "login",  id, pin, state }  -> { id, token, v, state }   (401 wrong ID or PIN)
//   POST /api/account { action: "logout" }  with  Authorization: Bearer <token>
// `state` is the device's progress; it is combined with the account's, and the result is returned.
import { bearer, checkPin, hashPin, isId, isPin, newToken, normId, tokenHash } from "../lib/auth.js";
import { clientAddress, json, readJson, saveMerged } from "../lib/http.js";
import { empty, validate } from "../lib/progress.js";
import { getStore } from "../lib/store.js";

const TRIES_PER_IP_HOUR = 60;      // create + login attempts from one network
const WRONG_PER_ID_HOUR = 10;      // wrong PINs before an ID is locked for the rest of the hour
const WRONG_PER_ID_DAY = 30;       // ... or for the rest of the day

async function issue(store, id, saved) {
  const token = newToken();
  await store.putToken(tokenHash(token), id);
  return json({ id, token, v: saved.v, state: saved.state });
}

export async function handleAccount(request, store) {
  if (!store) return json({ error: "not-configured" }, 503);
  const body = await readJson(request);
  if (!body) return json({ error: "bad-request" }, 400);

  if (body.action === "logout") {
    const token = bearer(request);
    if (token) await store.delToken(tokenHash(token));
    return json({ ok: true });
  }
  if (body.action !== "create" && body.action !== "login") return json({ error: "bad-request" }, 400);

  const id = normId(body.id), pin = String(body.pin ?? "");
  if (!isId(id)) return json({ error: "bad-id" }, 400);
  if (!isPin(pin)) return json({ error: "bad-pin" }, 400);
  let state = empty();
  if (body.state) {
    try { state = validate(body.state); } catch (e) { return json({ error: "bad-request" }, 400); }
  }
  if ((await store.hit(`ip:${clientAddress(request)}`, 3600)) > TRIES_PER_IP_HOUR) return json({ error: "slow-down" }, 429);

  if (body.action === "create") {
    if (!(await store.createAccount(id, await hashPin(pin), JSON.stringify(state)))) return json({ error: "taken" }, 409);
    return issue(store, id, { v: "1", state });
  }

  if ((await store.count(`wrong:${id}`, 3600)) >= WRONG_PER_ID_HOUR
    || (await store.count(`wrongday:${id}`, 86400)) >= WRONG_PER_ID_DAY) return json({ error: "locked" }, 423);
  const acct = await store.getAccount(id);
  if (!acct || !(await checkPin(pin, acct.pin))) {
    if (acct) { await store.hit(`wrong:${id}`, 3600); await store.hit(`wrongday:${id}`, 86400); }
    return json({ error: "wrong" }, 401);
  }
  // A device logging in brings its own progress along, whatever its reset count: adopt the account's.
  state.e = JSON.parse(acct.data).e || 0;
  const saved = await saveMerged(store, id, state, acct);
  return issue(store, id, saved);
}

export const POST = request => handleAccount(request, getStore());
