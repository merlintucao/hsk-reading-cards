// Accounts: just an ID, no password.
//   POST /api/account { action: "create", id, state }  -> { id, token, v, state }   (409 if the ID is taken)
//   POST /api/account { action: "login",  id, state }  -> { id, token, v, state }   (404 if there's no such ID)
//   POST /api/account { action: "logout" }  with  Authorization: Bearer <token>
// `state` is the device's progress; it is combined with the account's, and the result is returned.
// Anyone who types an ID gets into that account: the app tells people to pick an ID others won't guess.
import { bearer, isId, newToken, normId, tokenHash } from "../lib/auth.js";
import { clientAddress, json, readJson, saveMerged } from "../lib/http.js";
import { empty, validate } from "../lib/progress.js";
import { getStore } from "../lib/store.js";

const TRIES_PER_IP_HOUR = 60; // create + login attempts from one network: slows down guessing IDs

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

  const id = normId(body.id);
  if (!isId(id)) return json({ error: "bad-id" }, 400);
  let state = empty();
  if (body.state) {
    try { state = validate(body.state); } catch (e) { return json({ error: "bad-request" }, 400); }
  }
  if ((await store.hit(`ip:${clientAddress(request)}`, 3600)) > TRIES_PER_IP_HOUR) return json({ error: "slow-down" }, 429);

  if (body.action === "create") {
    if (!(await store.createAccount(id, JSON.stringify(state)))) return json({ error: "taken" }, 409);
    return issue(store, id, { v: "1", state });
  }

  const acct = await store.getAccount(id);
  if (!acct) return json({ error: "not-found" }, 404);
  // A device logging in brings its own progress along, whatever its reset count: adopt the account's.
  state.e = JSON.parse(acct.data).e || 0;
  const saved = await saveMerged(store, id, state, acct);
  return issue(store, id, saved);
}

export const POST = request => handleAccount(request, getStore());
