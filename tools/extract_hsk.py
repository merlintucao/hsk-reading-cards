"""Extract HSK 3.0 level items from downloaded hanzistroke pages.

Usage: python3 -I tools/extract_hsk.py <level1.html> <level2.html> <out.json>
"""
import json, re, sys

REC = re.compile(r'\{"id":"official_vocab:hsk30:(\d+):(\d+)"[^{}]*\}')

def extract(path, level):
    raw = open(path, encoding="utf-8").read()
    # Next.js streams the payload in chunks that can split a record mid-string.
    raw = re.sub(r'"\]\)</script><script>self\.__next_f\.push\(\[1,"', '', raw)
    text = raw.replace('\\"', '"').replace('\\\\', '\\')
    items = {}
    for m in REC.finditer(text):
        try:
            obj = json.loads(m.group(0))
        except json.JSONDecodeError:
            continue
        hz = obj.get("char") or obj.get("simplified") or obj.get("displayText")
        gloss = obj.get("meaning") or obj.get("definition") or ""
        if not hz:
            continue
        key = obj["id"]
        if key in items:
            continue
        items[key] = {
            "order": int(m.group(1)),
            "hanzi": hz,
            "pinyin": obj.get("pinyin", ""),
            "pos": obj.get("pos", ""),
            "src_gloss": gloss,
            "level": level,
            "kind": "char" if "char" in obj else "word",
        }
    out = sorted(items.values(), key=lambda r: r["order"])
    return out

l1 = extract(sys.argv[1], 1)
l2 = extract(sys.argv[2], 2)
print(f"L1: {len(l1)} ({sum(r['kind']=='char' for r in l1)} chars)  L2: {len(l2)} ({sum(r['kind']=='char' for r in l2)} chars)")
json.dump(l1 + l2, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, indent=0)
