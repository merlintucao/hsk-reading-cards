// Progress format shared by the app and the server (all times absolute):
//   { c: [[id, s, d, i, e100, r, l, m, t], ...],   word cards
//     g: [[key, s, d, i, e100, r, l, m, t], ...],  grammar cards
//     s: ["key", ...],                             grammar lessons opened
//     d: { day, newDone, revDone, extra, gramDone },
//     e: reset count: raised by "Reset progress"; a record with a higher count replaces one with a lower count }
// s = 1 learning / 2 review, d = due day, i = interval (days), e100 = ease x 100, r = reviews,
// l = lapses, m = due time in ms for minute steps (0 = none), t = last review time in ms (0 = unknown).

const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const KEY = /^[a-z]{1,20}$/;

function cleanCard(a, isWord) {
  if (!Array.isArray(a) || a.length < 8 || a.length > 9) return null;
  const [id, s, d, i, e, r, l, m, t = 0] = a;
  if (isWord ? !int(id, 0, 999) : !(typeof id === "string" && KEY.test(id))) return null;
  if (!(s === 1 || s === 2) || !int(d, 0, 200000) || !int(i, 0, 400) || !int(e, 100, 1000)
    || !int(r, 0, 1e6) || !int(l, 0, 1e6) || !int(m, 0, 1e13) || !int(t, 0, 1e13)) return null;
  return [id, s, d, i, e, r, l, m, t];
}

// Checks untrusted progress and returns a clean copy, or throws.
export function validate(o) {
  if (!o || typeof o !== "object") throw new Error("not an object");
  if (!Array.isArray(o.c) || o.c.length > 1000) throw new Error("bad word cards");
  if (!Array.isArray(o.g || []) || (o.g || []).length > 200) throw new Error("bad grammar cards");
  const c = o.c.map(a => cleanCard(a, true));
  const g = (o.g || []).map(a => cleanCard(a, false));
  if (c.includes(null) || g.includes(null)) throw new Error("bad card");
  const s = Array.isArray(o.s) ? o.s.filter(k => typeof k === "string" && KEY.test(k)).slice(0, 200) : [];
  const d0 = o.d && typeof o.d === "object" ? o.d : {};
  const n = x => (int(x, 0, 100000) ? x : 0);
  const d = { day: int(d0.day, 0, 200000) ? d0.day : 0, newDone: n(d0.newDone), revDone: n(d0.revDone), extra: n(d0.extra), gramDone: n(d0.gramDone) };
  return { c, g, s, d, e: int(o.e, 0, 1e6) ? o.e : 0 };
}

export const empty = () => ({ c: [], g: [], s: [], d: { day: 0, newDone: 0, revDone: 0, extra: 0, gramDone: 0 }, e: 0 });

// The newer of two copies of one card: the later review (to the minute) wins, then more reviews,
// then the later due day. Same rule as the app.
const minute = t => Math.round((t || 0) / 60000);
export function newer(a, b) {
  if (minute(a[8]) !== minute(b[8])) return minute(a[8]) > minute(b[8]);
  if (a[5] !== b[5]) return a[5] > b[5];
  return a[2] > b[2];
}

function mergeCards(a, b) {
  const map = new Map(a.map(x => [x[0], x]));
  for (const x of b) { const y = map.get(x[0]); if (!y || newer(x, y)) map.set(x[0], x); }
  return [...map.values()];
}

// Combines two progress records; neither loses a review. After a reset (higher `e`), the reset
// record replaces the older one instead.
export function merge(a, b) {
  if ((a.e || 0) !== (b.e || 0)) return (a.e || 0) > (b.e || 0) ? a : b;
  const s = [...new Set([...(a.s || []), ...(b.s || [])])];
  let d;
  if (a.d.day === b.d.day) {
    d = { day: a.d.day };
    for (const f of ["newDone", "revDone", "extra", "gramDone"]) d[f] = Math.max(a.d[f] || 0, b.d[f] || 0);
  } else d = a.d.day > b.d.day ? { ...a.d } : { ...b.d };
  return { c: mergeCards(a.c, b.c), g: mergeCards(a.g, b.g), s, d, e: a.e || 0 };
}
