// Where accounts keep their progress.
// On Vercel: Upstash Redis, added from the Vercel Marketplace, which sets the environment variables
// read below. Locally (no variables, not on Vercel): an in-memory store, for development and tests.

const ACCOUNT_TTL = 730 * 24 * 3600;   // an account unused for two years is removed
const TOKEN_TTL = 400 * 24 * 3600;     // a device stays logged in for 400 days after its last sync

const acctKey = id => `hsk:acct:${id}`;
const tokKey = hash => `hsk:tok:${hash}`;
const hitKey = (name, windowSec) => `hsk:hit:${name}:${Math.floor(Date.now() / 1000 / windowSec)}`;

// Lua scripts run atomically inside Redis.
const CREATE = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'v', '1', 'data', ARGV[1], 'created', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1`;
const CAS = `
if redis.call('HGET', KEYS[1], 'v') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[2], 'data', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1`;
const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

export function upstashStore(url, token, fetchFn = fetch) {
  async function cmd(args) {
    const res = await fetchFn(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`redis: ${body.error || res.status}`);
    return body.result;
  }
  return {
    // { v, data } or null
    async getAccount(id) {
      const [v, data] = await cmd(["HMGET", acctKey(id), "v", "data"]);
      return v == null || data == null ? null : { v: String(v), data };
    },
    async createAccount(id, data) {
      return (await cmd(["EVAL", CREATE, "1", acctKey(id), data, String(Date.now()), String(ACCOUNT_TTL)])) === 1;
    },
    // Saves progress only if the stored version is still `prev`; returns true if saved.
    async casProgress(id, prev, data) {
      return (await cmd(["EVAL", CAS, "1", acctKey(id), String(prev), String(Number(prev) + 1), data, String(ACCOUNT_TTL)])) === 1;
    },
    async putToken(hash, id) { await cmd(["SET", tokKey(hash), id, "EX", String(TOKEN_TTL)]); },
    async getToken(hash) { return (await cmd(["GET", tokKey(hash)])) || null; },
    async touchToken(hash) { await cmd(["EXPIRE", tokKey(hash), String(TOKEN_TTL)]); },
    async delToken(hash) { await cmd(["DEL", tokKey(hash)]); },
    // Counts one event under `name` in the current window; returns the count so far.
    async hit(name, windowSec) { return Number(await cmd(["EVAL", HIT, "1", hitKey(name, windowSec), String(windowSec)])); },
    async count(name, windowSec) { return Number((await cmd(["GET", hitKey(name, windowSec)])) || 0); },
  };
}

export function memoryStore() {
  const accounts = new Map(), tokens = new Map(), hits = new Map();
  return {
    async getAccount(id) { const a = accounts.get(id); return a ? { ...a } : null; },
    async createAccount(id, data) {
      if (accounts.has(id)) return false;
      accounts.set(id, { v: "1", data });
      return true;
    },
    async casProgress(id, prev, data) {
      const a = accounts.get(id);
      if (!a || a.v !== String(prev)) return false;
      accounts.set(id, { ...a, v: String(Number(prev) + 1), data });
      return true;
    },
    async putToken(hash, id) { tokens.set(hash, id); },
    async getToken(hash) { return tokens.get(hash) || null; },
    async touchToken() {},
    async delToken(hash) { tokens.delete(hash); },
    async hit(name, windowSec) { const k = hitKey(name, windowSec), n = (hits.get(k) || 0) + 1; hits.set(k, n); return n; },
    async count(name, windowSec) { return hits.get(hitKey(name, windowSec)) || 0; },
  };
}

// Finds Upstash's REST settings under any name prefix. Connecting Upstash from the Vercel Marketplace
// adds KV_REST_API_URL / KV_REST_API_TOKEN, or <PREFIX>_KV_REST_API_URL ... when a custom prefix is
// chosen; Upstash's own console uses UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.
export function findUpstash(env) {
  const names = Object.keys(env).filter(k => env[k]).sort((a, b) => a.length - b.length || a.localeCompare(b));
  for (const k of names) {
    const tokenName = /REST_API_URL$/.test(k) ? k.replace(/REST_API_URL$/, "REST_API_TOKEN")
      : /REDIS_REST_URL$/.test(k) ? k.replace(/REDIS_REST_URL$/, "REDIS_REST_TOKEN") : null;
    if (tokenName && env[tokenName] && /^https:\/\//.test(env[k])) return { url: env[k], token: env[tokenName], names: [k, tokenName] };
  }
  return null;
}
// Names (never values) of settings that look like a database's, to explain a missing setup.
export const databaseSettingNames = env =>
  Object.keys(env).filter(k => /REDIS|UPSTASH|KV|STORAGE|DATABASE/i.test(k) && !/^npm_/i.test(k)).sort();

let shared;
// The store for this deployment, or null when accounts aren't set up (on Vercel without a database).
export function getStore(env = process.env) {
  if (shared !== undefined) return shared;
  const found = findUpstash(env);
  shared = found ? upstashStore(found.url, found.token) : env.VERCEL ? null : memoryStore();
  return shared;
}
