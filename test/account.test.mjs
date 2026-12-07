import test from "node:test";
import assert from "node:assert/strict";
import { checkPin, hashPin, isId, normId } from "../lib/auth.js";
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

test("ids and PINs", async () => {
  assert.equal(normId("  Minh.HSK "), "minh.hsk");
  for (const ok of ["minh", "minh.hsk", "a_1-b", "abc"]) assert.ok(isId(ok), ok);
  for (const bad of ["ab", ".minh", "minh.", "mình", "a b c", "x".repeat(21)]) assert.ok(!isId(bad), bad);
  const h = await hashPin("4821");
  assert.match(h, /^s1\$/);
  assert.ok(!h.includes("4821"));
  assert.equal(await checkPin("4821", h), true);
  assert.equal(await checkPin("4822", h), false);
  assert.equal(await checkPin("4821", "garbage"), false);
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
  let r = await handleAccount(acct({ action: "create", id: "Minh.HSK", pin: "4821", state: state([card(1)]) }), store);
  assert.equal(r.status, 200);
  const phone = await r.json();
  assert.equal(phone.id, "minh.hsk");
  assert.ok(phone.token.length >= 40);

  r = await handleAccount(acct({ action: "create", id: "minh.hsk", pin: "1111", state: state([]) }), store);
  assert.equal(r.status, 409, "an ID can be taken only once");

  r = await handleAccount(acct({ action: "login", id: "minh.hsk", pin: "4821", state: state([card(2)]) }), store);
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

test("wrong PINs lock the ID; floods and bad input are refused", async () => {
  const store = memoryStore();
  await handleAccount(acct({ action: "create", id: "lan", pin: "0000" }), store);
  for (let i = 0; i < 10; i++) {
    const r = await handleAccount(acct({ action: "login", id: "lan", pin: String(1000 + i) }, `9.9.9.${i}`), store);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: "wrong" });
  }
  assert.equal((await handleAccount(acct({ action: "login", id: "lan", pin: "0000" }, "5.5.5.5"), store)).status, 423, "even the right PIN waits once locked");
  assert.equal((await handleAccount(acct({ action: "login", id: "nobody", pin: "0000" }), store)).status, 401);

  assert.equal((await handleAccount(acct({ action: "create", id: "x", pin: "0000" }), store)).status, 400);
  assert.equal((await handleAccount(acct({ action: "create", id: "okay", pin: "12a4" }), store)).status, 400);
  assert.equal((await handleAccount(acct({ action: "create", id: "okay", pin: "1234", state: { c: [["bad"]] } }), store)).status, 400);
  assert.equal((await handleAccount(new Request("http://x/api/account", { method: "POST", body: "x".repeat(300000) }), store)).status, 400);
  assert.equal((await readSync(syncGet("not-a-real-token-but-long-enough-xx"), store)).status, 401);
  assert.equal((await readSync(syncGet("x"), null)).status, 503);

  const flood = memoryStore();
  for (let i = 0; i < 60; i++) await handleAccount(acct({ action: "login", id: "nobody", pin: "0000" }, "7.7.7.7"), flood);
  assert.equal((await handleAccount(acct({ action: "login", id: "nobody", pin: "0000" }, "7.7.7.7"), flood)).status, 429);
});

test("a save that loses a race is retried on the newer version", async () => {
  const store = memoryStore();
  const { token } = await (await handleAccount(acct({ action: "create", id: "race", pin: "1234", state: state([card(1)]) }), store)).json();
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
    const result = args[0] === "HMGET" ? ["s1$a$b", "4", "{\"c\":[]}"] : args[0] === "GET" ? "minh" : 1;
    return new Response(JSON.stringify({ result }), { status: 200 });
  };
  const s = upstashStore("https://example.upstash.io", "tok", fake);
  assert.deepEqual(await s.getAccount("minh"), { pin: "s1$a$b", v: "4", data: "{\"c\":[]}" });
  assert.equal(await s.casProgress("minh", "4", "{}"), true);
  assert.equal(await s.createAccount("minh", "s1$a$b", "{}"), true);
  assert.equal(await s.getToken("abc"), "minh");
  assert.equal(sent[0].auth, "Bearer tok");
  assert.deepEqual(sent[0].args, ["HMGET", "hsk:acct:minh", "pin", "v", "data"]);
  assert.deepEqual(sent[1].args.slice(0, 1).concat(sent[1].args.slice(2, 7)), ["EVAL", "1", "hsk:acct:minh", "4", "5", "{}"]);
  assert.deepEqual(sent[3].args, ["GET", "hsk:tok:abc"]);
  const failing = upstashStore("https://example.upstash.io", "tok", async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 }));
  await assert.rejects(() => failing.getAccount("minh"), /WRONGPASS/);
});

test("reset on one device replaces progress everywhere; login still keeps guest progress", async () => {
  const store = memoryStore();
  const phone = await (await handleAccount(acct({ action: "create", id: "reset.me", pin: "2468", state: state([card(1), card(2)]) }), store)).json();
  let j = await (await writeSync(syncPost(phone.token, { ...state([]), e: 1 }), store)).json();
  assert.deepEqual([j.state.c.length, j.state.e], [0, 1], "the reset record replaces the old progress");
  j = await (await writeSync(syncPost(phone.token, state([card(1), card(2)])), store)).json();
  assert.deepEqual([j.state.c.length, j.state.e], [0, 1], "a device still on the old count cannot bring old progress back");
  j = await (await handleAccount(acct({ action: "login", id: "reset.me", pin: "2468", state: state([card(7)]) }), store)).json();
  assert.deepEqual([j.state.c.map(x => x[0]), j.state.e], [[7], 1], "logging in merges this device's guest progress");
});
