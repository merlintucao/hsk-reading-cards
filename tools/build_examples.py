"""Check the example-sentence bank and generate its pinyin.

Source: data/examples/*.txt, one sentence per line:

    我 爱 吃 饺子 。 = I love eating dumplings.

Chinese is written as space-separated words. Every word must be on the HSK 1-2 list or in
EXTRAS. Lines starting with // or # are notes and are skipped.

Words on the list twice are told apart like this:
    点      o'clock / dot (item 32)     点@335   to order (item 335)
    花      flower (item 357)           花@356   to spend (item 356)
    过      to pass (item 346)          过{guo}  the "have done" particle (item 350)
Any word can carry a reading in braces, e.g. 只{zhǐ} "only"; if that reading is not the
list's reading, the word counts as an extra, not as an example of the list item.

Each sentence becomes an example for every list item it uses, so one sentence serves
several words.

Usage: python3 -I tools/build_examples.py data/hsk_raw.json data/examples data/examples.json
"""
import glob, json, os, re, sys
from collections import Counter

raw_path, src_dir, out_path = sys.argv[1:4]
vi_dir = sys.argv[4] if len(sys.argv) > 4 else os.path.join(os.path.dirname(src_dir.rstrip("/")), "examples_vi")
raw = json.load(open(raw_path, encoding="utf-8"))

# Vietnamese translations: data/examples_vi/*.txt, one line per sentence, "中文。 = Tiếng Việt."
VI, vi_errors = {}, []
for path in sorted(glob.glob(os.path.join(vi_dir, "*.txt"))):
    for ln, line in enumerate(open(path, encoding="utf-8"), 1):
        line = line.strip()
        if not line or line.startswith("//") or line.startswith("#"):
            continue
        if " = " not in line:
            vi_errors.append(f"{os.path.basename(path)}:{ln} missing ' = Vietnamese'"); continue
        zh, vi = [x.strip() for x in line.split(" = ", 1)]
        zh = zh.replace(" ", "")
        if zh in VI and VI[zh] != vi:
            vi_errors.append(f"{os.path.basename(path)}:{ln} second translation for {zh}")
        if not vi or vi[-1] not in ".?!\"')":
            vi_errors.append(f"{os.path.basename(path)}:{ln} Vietnamese should end with punctuation: {vi!r}")
        VI[zh] = vi

EXTRAS = {"杯": "bēi", "没": "méi", "北京": "Běijīng"}
PROPER = {"中国": "Zhōngguó", "北京": "Běijīng", "汉语": "Hànyǔ", "中文": "Zhōngwén"}
PUNCT = {"，": ",", "。": ".", "？": "?", "！": "!", "、": ",", "：": ":"}
NUMS = set("零一二三四五六七八九十两")
DEFAULT_SENSE = {"点": 32, "花": 357, "过": 346}

by_id = {r["order"]: r for r in raw}
ids_by_hz = {}
for r in raw:
    ids_by_hz.setdefault(r["hanzi"], []).append(r["order"])

TONE = {}
for i, s in enumerate(["āēīōūǖ", "áéíóúǘ", "ǎěǐǒǔǚ", "àèìòùǜ"]):
    for ch in s:
        TONE[ch] = i + 1

def tone(p):
    for ch in p:
        if ch in TONE:
            return TONE[ch]
    return 5

def joined(py):
    syl = py.split("/")[0].split()
    out = syl[0]
    for s in syl[1:]:
        out += ("'" if s[0] in "aeoāáǎàēéěèōóǒò" else "") + s
    return out

def resolve(tok, where, errors):
    """Return (hanzi, pinyin, item id or -1)."""
    m = re.fullmatch(r"(.+?)(?:@(\d+))?(?:\{(.+)\})?", tok)
    hz, at, forced = m.group(1), m.group(2), m.group(3)
    if hz in PUNCT:
        return hz, PUNCT[hz], -1
    if at:
        iid = int(at)
        if iid not in by_id or by_id[iid]["hanzi"] != hz:
            errors.append(f"{where} {tok!r}: item {at} is not {hz}")
            return hz, "?", -1
        return hz, forced or joined(by_id[iid]["pinyin"]), iid
    if forced:
        for iid in ids_by_hz.get(hz, []):
            if joined(by_id[iid]["pinyin"]) == forced:
                return hz, forced, iid
        if hz in ids_by_hz or hz in EXTRAS:
            return hz, forced, -1
        errors.append(f"{where} {hz!r} is not on the list")
        return hz, forced, -1
    if hz in ids_by_hz:
        iid = DEFAULT_SENSE.get(hz, ids_by_hz[hz][0])
        return hz, joined(by_id[iid]["pinyin"]), iid
    if hz in EXTRAS:
        return hz, EXTRAS[hz], -1
    errors.append(f"{where} {hz!r} is not on the list")
    return hz, "?", -1

errors, warnings, bank, extras_used = [], [], [], Counter()
seen = {}
files = sorted(glob.glob(os.path.join(src_dir, "*.txt")))
for path in files:
    for ln, line in enumerate(open(path, encoding="utf-8"), 1):
        line = line.strip()
        if not line or line.startswith("//") or line.startswith("#"):
            continue
        where = f"{os.path.basename(path)}:{ln}"
        if " = " not in line:
            errors.append(f"{where} missing ' = English'"); continue
        zh, en = [x.strip() for x in line.split(" = ", 1)]
        hzs, pys, iids = [], [], []
        for tok in zh.split():
            hz, py, iid = resolve(tok, where, errors)
            hzs.append(hz); pys.append(py); iids.append(iid)
            if iid == -1 and hz not in PUNCT:
                extras_used[hz + (f"{{{py}}}" if hz in ids_by_hz else "")] += 1

        def next_tone(i):
            if i + 1 < len(hzs) and hzs[i + 1] not in PUNCT:
                return tone(pys[i + 1])
            return None
        for i, h in enumerate(hzs):
            if h == "不":
                pys[i] = "bú" if next_tone(i) == 4 else "bù"
            elif h == "一":
                prev = hzs[i - 1] if i else None
                nxt = hzs[i + 1] if i + 1 < len(hzs) else None
                nt = next_tone(i)
                if nt is None or prev in ("第", "星期") or prev in NUMS or nxt in ("月", "号", "日") or nxt in NUMS:
                    pys[i] = "yī"
                else:
                    pys[i] = "yí" if nt in (4, 5) else "yì"
            if h in PROPER:
                pys[i] = PROPER[h]
        for i, h in enumerate(hzs):
            if h not in PUNCT:
                pys[i] = pys[i][0].upper() + pys[i][1:]
                break
        if hzs[-1] not in PUNCT:
            errors.append(f"{where} Chinese should end with punctuation: {zh}")
        if not en or en[-1] not in ".?!\"')":
            errors.append(f"{where} English should end with punctuation: {en!r}")
        text = "".join(hzs)
        if text in seen:
            warnings.append(f"{where} repeats {seen[text]}: {text}")
            continue
        seen[text] = where
        if len(text) > 18:
            warnings.append(f"{where} long ({len(text)} chars): {text}")
        if text not in VI:
            errors.append(f"{where} no Vietnamese translation: {text}")
        bank.append({"z": "|".join(hzs), "p": "|".join(pys), "e": en, "v": VI.get(text, ""), "i": iids})

cover = Counter()
for s in bank:
    for iid in set(s["i"]):
        if iid >= 0:
            cover[iid] += 1
zero = [i for i in by_id if cover[i] == 0]
one = [i for i in by_id if cover[i] == 1]
print(f"files: {len(files)}  sentences: {len(bank)}  avg length: "
      f"{sum(len(s['z'].replace('|','')) for s in bank) / max(len(bank),1):.1f} chars")
print(f"items with 0 examples: {len(zero)}   with 1: {len(one)}   with 2+: {500 - len(zero) - len(one)}")
print(f"extras used: {dict(extras_used)}")
if zero:
    print("  no example yet:", " ".join(f"{i}{by_id[i]['hanzi']}" for i in zero[:80]), "…" if len(zero) > 80 else "")
if one and len(one) <= 80:
    print("  only one example:", " ".join(f"{i}{by_id[i]['hanzi']}" for i in one))
for w in warnings[:30]:
    print("warning:", w)
unused_vi = sorted(set(VI) - set(seen))
for u in unused_vi[:20]:
    print("warning: Vietnamese line with no sentence:", u)
errors += vi_errors
print(f"vietnamese: {sum(1 for s in bank if s['v'])}/{len(bank)} sentences translated, {len(unused_vi)} unused lines")
if errors:
    print("\n".join(errors[:80]))
    raise SystemExit(f"{len(errors)} problem(s)")
with open(out_path, "w", encoding="utf-8") as f:
    f.write("[\n" + ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in bank) + "\n]\n")
print(f"wrote {out_path} ({os.path.getsize(out_path)} bytes)")
