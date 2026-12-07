import test from "node:test";
import assert from "node:assert/strict";
import { isId, normId } from "../lib/auth.js";
import { merge, validate } from "../lib/progress.js";
import { memoryStore, upstashStore } from "../lib/store.js";
import { handleAccount } from "../api/account.js";
import { readSync, writeSync } from "../api/sync.js";

const NOW = 1_800_000_000_000, DAY = 20833;
const card = (id, { r = 1, d = DAY + 1, t = NOW, i = 1 } = {}) => [id, 2, d, i, 250, r, 0, 0, t];
const state = (c, extra = {}) => ({ c, g: [], s: [], d: { day: DAY, newDone: 0, revDone: 0, extra: 0, gramDone: 0, ...extra } });
const acct = (body, ip = "1.2.3.4") => new Request("http://x/api/account", { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify(body) });
const syncGet = (token, qs = "") => new Request("http://x/api/sync" + qs, { headers: { authorization: `Bearer ${token}` } });
const syncPost = (token, st) => new Request("http://x/api/sync", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ state: st }) });
const byId = st => Object.fromEntries(st.c.map(x => [x[0], x]));

test("ids", () => {
  assert.equal(normId("  Minh.HSK "), "minh.hsk");
  assert.equal(normId("M"), "m");
  for (const ok of ["m", "7", "ab", "minh", "minh.hsk", "a_1-b", "x".repeat(20)]) assert.ok(isId(ok), ok);
  for (const bad of ["", ".", "-m", ".minh", "minh.", "mình", "a b c", "x".repeat(21)]) assert.ok(!isId(bad), bad);
});

test("validate and merge progress", () => {
  assert.throws(() => validate({ c: [[1, 3, 0, 0, 250, 0, 0, 0]] }));
  assert.throws(() => validate({ c: "nope" }));
  const m = merge(state([card(1, { t: NOW - 60e3, i: 1 }), card(2, { t: NOW, i: 9 })], { newDone: 4 }),
    state([card(1, { t: NOW, i: 3 }), card(2, { t: NOW - 3600e3 }), card(3)], { newDone: 6 }));
  const by = byId(m);
  assert.deepEqual([by[1][3], by[2][3], !!by[3], m.d.newDone], [3, 9, true, 6]);
});

test("create, log in on a second device, sync both ways, log out", async () => {
  const store = memoryStore();
  let r = await handleAccount(acct({ action: "create", id: "Minh.HSK", state: state([card(1)]) }), store);
  assert.equal(r.status, 200);
  const phone = await r.json();
  assert.equal(phone.id, "minh.hsk");
  assert.ok(phone.token.length >= 40);

  r = await handleAccount(acct({ action: "create", id: "minh.hsk", state: state([]) }), store);
  assert.equal(r.status, 409, "an ID can be taken only once");

  r = await handleAccount(acct({ action: "login", id: "minh.hsk", state: state([card(2)]) }), store);
  assert.equal(r.status, 200);
  const laptop = await r.json();
  assert.deepEqual(Object.keys(byId(laptop.state)).sort(), ["1", "2"], "login combines the laptop's progress with the account");
  assert.notEqual(laptop.token, phone.token);

  r = await readSync(syncGet(phone.token), store);
  let j = await r.json();
  assert.deepEqual(Object.keys(byId(j.state)).sort(), ["1", "2"], "the phone sees the laptop's card");
  r = await readSync(syncGet(phone.token, `?v=${j.v}`), store);
  assert.deepEqual(await r.json(), { v: j.v, same: true });

  r = await writeSync(syncPost(phone.token, state([card(1, { t: NOW + 120e3, i: 4 }), card(2, { t: NOW - 86400e3, i: 30 })])), store);
  j = await r.json();
  assert.equal(byId(j.state)[1][3], 4, "newer review from the phone wins");
  assert.equal(byId(j.state)[2][3], 1, "older copy does not overwrite the laptop's newer one");

  r = await handleAccount(new Request("http://x/api/account", { method: "POST", headers: { authorization: `Bearer ${phone.token}` }, body: JSON.stringify({ action: "logout" }) }), store);
  assert.equal(r.status, 200);
  assert.equal((await readSync(syncGet(phone.token), store)).status, 401, "a logged-out token stops working");
  assert.equal((await readSync(syncGet(laptop.token), store)).status, 200, "other devices stay logged in");
});

test("unknown IDs, floods and bad input are refused", async () => {
  const store = memoryStore();
  let r = await handleAccount(acct({ action: "login", id: "nobody" }), store);
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: "not-found" });

  assert.equal((await handleAccount(acct({ action: "create", id: ".x" }), store)).status, 400);
  assert.equal((await handleAccount(acct({ action: "create", id: "okay", state: { c: [["bad"]] } }), store)).status, 400);
  assert.equal((await handleAccount(new Request("http://x/api/account", { method: "POST", body: "x".repeat(300000) }), store)).status, 400);
  assert.equal((await readSync(syncGet("not-a-real-token-but-long-enough-xx"), store)).status, 401);
  assert.equal((await readSync(syncGet("x"), null)).status, 503);

  const flood = memoryStore();
  for (let i = 0; i < 60; i++) await handleAccount(acct({ action: "login", id: "nobody" }, "7.7.7.7"), flood);
  assert.equal((await handleAccount(acct({ action: "login", id: "nobody" }, "7.7.7.7"), flood)).status, 429, "guessing IDs from one network is slowed down");
});

test("a save that loses a race is retried on the newer version", async () => {
  const store = memoryStore();
  const { token } = await (await handleAccount(acct({ action: "create", id: "race", state: state([card(1)]) }), store)).json();
  const realCas = store.casProgress;
  let raced = false;
  store.casProgress = async (id, prev, data) => {
    if (!raced) { raced = true; await realCas(id, prev, JSON.stringify(state([card(1), card(9)]))); return false; }
    return realCas(id, prev, data);
  };
  const j = await (await writeSync(syncPost(token, state([card(2)])), store)).json();
  assert.deepEqual(j.state.c.map(x => x[0]).sort(), [1, 2, 9]);
  assert.equal(j.v, "3");
});

test("upstash adapter speaks the REST command format", async () => {
  const sent = [];
  const fake = async (url, init) => {
    const args = JSON.parse(init.body);
    sent.push({ auth: init.headers.Authorization, args });
    const result = args[0] === "HMGET" ? ["4", "{\"c\":[]}"] : args[0] === "GET" ? "minh" : 1;
    return new Response(JSON.stringify({ result }), { status: 200 });
  };
  const s = upstashStore("https://example.upstash.io", "tok", fake);
  assert.deepEqual(await s.getAccount("minh"), { v: "4", data: "{\"c\":[]}" });
  assert.equal(await s.casProgress("minh", "4", "{}"), true);
  assert.equal(await s.createAccount("minh", "{}"), true);
  assert.equal(await s.getToken("abc"), "minh");
  assert.equal(sent[0].auth, "Bearer tok");
  assert.deepEqual(sent[0].args, ["HMGET", "hsk:acct:minh", "v", "data"]);
  assert.deepEqual(sent[1].args.slice(0, 1).concat(sent[1].args.slice(2, 7)), ["EVAL", "1", "hsk:acct:minh", "4", "5", "{}"]);
  assert.deepEqual(sent[3].args, ["GET", "hsk:tok:abc"]);
  const failing = upstashStore("https://example.upstash.io", "tok", async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 }));
  await assert.rejects(() => failing.getAccount("minh"), /WRONGPASS/);
});

test("reset on one device replaces progress everywhere; login still keeps guest progress", async () => {
  const store = memoryStore();
  const phone = await (await handleAccount(acct({ action: "create", id: "reset.me", state: state([card(1), card(2)]) }), store)).json();
  let j = await (await writeSync(syncPost(phone.token, { ...state([]), e: 1 }), store)).json();
  assert.deepEqual([j.state.c.length, j.state.e], [0, 1], "the reset record replaces the old progress");
  j = await (await writeSync(syncPost(phone.token, state([card(1), card(2)])), store)).json();
  assert.deepEqual([j.state.c.length, j.state.e], [0, 1], "a device still on the old count cannot bring old progress back");
  j = await (await handleAccount(acct({ action: "login", id: "reset.me", state: state([card(7)]) }), store)).json();
  assert.deepEqual([j.state.c.map(x => x[0]), j.state.e], [[7], 1], "logging in merges this device's guest progress");
});

test("finds the Upstash settings under any prefix, and lists names (not values) when missing", async () => {
  const { findUpstash, databaseSettingNames } = await import("../lib/store.js");
  const { notConfigured } = await import("../lib/http.js");
  const url = "https://eu1-fine-cat-123.upstash.io";
  assert.deepEqual(findUpstash({ KV_REST_API_URL: url, KV_REST_API_TOKEN: "t1", KV_REST_API_READ_ONLY_TOKEN: "ro" }).names, ["KV_REST_API_URL", "KV_REST_API_TOKEN"]);
  assert.equal(findUpstash({ STORAGE_KV_REST_API_URL: url, STORAGE_KV_REST_API_TOKEN: "t2" }).token, "t2");
  assert.equal(findUpstash({ UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: "t3" }).token, "t3");
  assert.equal(findUpstash({ REDIS_URL: "rediss://default:secret@x.upstash.io:6379" }), null);
  assert.equal(findUpstash({ KV_REST_API_URL: url }), null, "a URL without its token isn't enough");
  const env = { VERCEL: "1", REDIS_URL: "rediss://default:secret@x:6379", PATH: "/bin" };
  assert.deepEqual(databaseSettingNames(env), ["REDIS_URL"]);
  const body = await notConfigured(env).json();
  assert.equal(body.error, "not-configured");
  assert.deepEqual(body.found, ["REDIS_URL"]);
  assert.ok(!JSON.stringify(body).includes("secret"), "values are never shown");
});
