import { merge } from "./progress.js";
import { databaseSettingNames } from "./store.js";

export const MAX_BODY = 200_000; // bytes; a full progress record is about 30 KB

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

// Accounts aren't set up: say which database-like settings this deployment can see (names only).
export const notConfigured = (env = process.env) => json({
  error: "not-configured",
  help: "Connect Upstash for Redis to this Vercel project for the Production environment, then redeploy.",
  found: databaseSettingNames(env),
}, 503);

export const clientAddress = request =>
  (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for") || "local").split(",")[0].trim();

// The request's JSON body, or null if it is missing, too large or not JSON.
export async function readJson(request) {
  const text = await request.text();
  if (!text || text.length > MAX_BODY) return null;
  try { return JSON.parse(text); } catch (e) { return null; }
}

// Combines `incoming` with the account's saved progress and saves the result, retrying if another
// device saved in between. Returns { v, state }, or null if the account no longer exists.
export async function saveMerged(store, id, incoming, known = null) {
  for (let i = 0; i < 5; i++) {
    const cur = known || await store.getAccount(id);
    known = null;
    if (!cur) return null;
    const merged = merge(JSON.parse(cur.data), incoming);
    const data = JSON.stringify(merged);
    if (data === cur.data) return { v: cur.v, state: merged };
    if (await store.casProgress(id, cur.v, data)) return { v: String(Number(cur.v) + 1), state: merged };
  }
  throw new Error("busy");
}
