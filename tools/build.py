"""Merge the extracted HSK list with the English glosses, check it, and inject it into the page.

Usage: python3 -I tools/build.py data/hsk_raw.json data/glosses.json hsk-reader.html
"""
import json, os, re, sys, random

raw_path, gloss_path, page_path = sys.argv[1:4]
raw = json.load(open(raw_path, encoding="utf-8"))
glosses = json.load(open(gloss_path, encoding="utf-8"))
vi_path = os.path.join(os.path.dirname(gloss_path), "glosses_vi.json")
glosses_vi = json.load(open(vi_path, encoding="utf-8")) if os.path.exists(vi_path) else {}

POS_FULL = {
    "adjective/phrase": "phrase", "verb/phrase": "v. phrase",
    "adverb/phrase": "phrase", "phrase": "phrase", "固定短语": "phrase",
    "动词": "v.", "形容词": "adj.",
}
POS = {"名": "n.", "动": "v.", "形": "adj.", "副": "adv.", "代": "pron.", "数": "num.",
       "量": "mw.", "助": "part.", "介": "prep.", "连": "conj.", "叹": "interj.",
       "叹词": "interj.", "前缀": "prefix", "后缀": "suffix", "数量": "num.+mw."}

def pos_en(p):
    p = p.strip()
    if p in POS_FULL:
        return POS_FULL[p]
    main = re.sub(r"（[^）]*）", "", p)          # drop secondary uses in （…）
    parts = [x for x in main.split("、") if x]
    out = []
    for x in parts:
        if x not in POS:
            raise SystemExit(f"unknown part of speech {x!r} in {p!r}")
        if POS[x] not in out:
            out.append(POS[x])
    return " / ".join(out)

errors = []
records = []
for r in raw:
    rid = r["order"]
    g = glosses.get(str(rid), "").strip()
    py = re.sub(r"\s+", " ", r["pinyin"].strip())
    if not r["hanzi"] or not py or not g:
        errors.append(f"empty field at {rid} {r['hanzi']}")
    gv = glosses_vi.get(str(rid), "").strip()
    if glosses_vi and not gv:
        errors.append(f"no Vietnamese meaning for {rid} {r['hanzi']}")
    records.append([rid, r["hanzi"], py, pos_en(r["pos"]), g, r["level"], gv])

lv1 = sum(1 for x in records if x[5] == 1)
lv2 = sum(1 for x in records if x[5] == 2)
if (lv1, lv2) != (300, 200):
    errors.append(f"counts are {lv1}/{lv2}, expected 300/200")
seen = set()
for x in records:
    k = (x[1], x[2], x[5], x[3])
    if k in seen:
        errors.append(f"duplicate {k}")
    seen.add(k)
extra = set(glosses) - {str(x[0]) for x in records}
extra |= set(glosses_vi) - {str(x[0]) for x in records}
if extra:
    errors.append(f"glosses with no item: {sorted(extra)}")
if errors:
    raise SystemExit("BUILD FAILED:\n" + "\n".join(errors))

blob = json.dumps(records, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
page = open(page_path, encoding="utf-8").read()
pat = re.compile(r'(<script type="application/json" id="hsk-data">)(.*?)(</script>)', re.S)
if not pat.search(page):
    raise SystemExit("data tag not found in page")
page = pat.sub(lambda m: m.group(1) + blob + m.group(3), page, count=1)
gpath = "data/grammar.json"
if os.path.exists(gpath):
    gblob = open(gpath, encoding="utf-8").read().strip().replace("<", "\\u003c")
    gpat = re.compile(r'(<script type="application/json" id="grammar-data">)(.*?)(</script>)', re.S)
    if not gpat.search(page):
        raise SystemExit("grammar data tag not found in page")
    page = gpat.sub(lambda m: m.group(1) + gblob + m.group(3), page, count=1)
open(page_path, "w", encoding="utf-8").write(page)

print(f"OK: HSK 1 = {lv1}, HSK 2 = {lv2}, data = {len(blob.encode())} bytes, page = {len(page.encode())} bytes")
random.seed(7)
src = {r["order"]: r for r in raw}
print("Spot check (id | hanzi | pinyin | pos | my gloss || site gloss):")
for x in sorted(random.sample(records, 20)):
    print(f"  {x[0]:>3} {x[1]} | {x[2]} | {x[3]} | {x[4]} || {src[x[0]]['src_gloss'][:50]}")

# Local preview copy, wrapped the way the Artifact publish skeleton wraps the page.
import os
os.makedirs("preview", exist_ok=True)
with open("preview/index.html", "w", encoding="utf-8") as f:
    f.write('<!doctype html><html><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
            '<style>:root{padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}'
            'body{margin:0}[hidden]{display:none!important}</style></head><body>' + page + '</body></html>')
print("preview written to preview/index.html")

# The published pages: one complete document each (head elements in <head>).
#   dist/      the Vercel site: accounts on (the page talks to the /api functions)
#   artifact/  the claude.ai version: guest only (that page can't reach a server)
SEARCH = ("A phone-friendly flashcard app for reading HSK 1 and HSK 2 Chinese vocabulary with spaced review. "
          "Learners read the characters, flip each card for tone-coloured pinyin, the meaning in English or Vietnamese, "
          "audio and an example sentence, and practise grammar patterns in short drills. "
          "Dark deep-space look with star rewards, similar to Anki-style flashcards.")
split = page.index('<div class="app" id="app">')
head_part, body_part = page[:split], page[split:]
title = re.search(r"<title>.*?</title>\n?", head_part).group(0)
head_part = head_part.replace(title, "", 1)

def write_site(out_dir, extra_head=""):
    os.makedirs(out_dir, exist_ok=True)
    with open(f"{out_dir}/index.html", "w", encoding="utf-8") as f:
        f.write('<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
                + title.strip() + '\n<meta name="claude:search" content="' + SEARCH + '">\n'
                '<style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'
                'html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}'
                'img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style>\n'
                + extra_head + head_part.strip() + '\n</head><body>\n' + body_part.strip() + '\n</body></html>\n')
    print(f"page written to {out_dir}/index.html")

write_site("dist", '<script>window.HSK_CONFIG = { api: "/api" };</script>\n')
write_site("artifact")

import shutil
if os.path.exists("data/examples.json"):
    # The page fetches examples.json from beside itself, so every output needs a copy.
    for out_dir in ("preview", "dist", "artifact"):
        shutil.copy("data/examples.json", f"{out_dir}/examples.json")
    print("copied data/examples.json to preview/, dist/ and artifact/")
