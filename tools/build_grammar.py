"""Grammar points for HSK 1-2, with rules that find each pattern in the example-sentence bank.

level: the HSK level of the pattern's key words in the app's word list.
step:  teaching order from easiest (1) to hardest (52); bands are Starter 1-17, Core 18-35, Stretch 36-52.
pattern: the formula shown in the lesson; [x] marks a slot.
Each rule returns the token positions to highlight, or None when the sentence doesn't show the pattern.

Usage: python3 -I tools/build_grammar.py data/hsk_raw.json data/examples.json data/grammar.json
"""
import json, re, sys
from collections import Counter

raw_path, bank_path, out_path = sys.argv[1:4]
raw = json.load(open(raw_path, encoding="utf-8"))
bank = json.load(open(bank_path, encoding="utf-8"))

# part of speech per item, from the Chinese labels (primary uses only)
POSMAP = {"名": "n", "动": "v", "形": "adj", "副": "adv", "代": "pron", "数": "num", "量": "mw", "助": "part",
          "介": "prep", "连": "conj", "叹": "interj", "叹词": "interj", "动词": "v", "形容词": "adj"}
POS = {}
for r in raw:
    p = re.sub(r"（[^）]*）", "", r["pos"])
    tags = set()
    for x in p.split("、"):
        if x in POSMAP:
            tags.add(POSMAP[x])
    if "verb/phrase" in r["pos"]:
        tags.add("v")
    POS[r["order"]] = tags

def tag(i, t): return i >= 0 and t in POS[i]
is_v = lambda i: tag(i, "v")
is_n = lambda i: tag(i, "n")
is_pron = lambda i: tag(i, "pron")
is_adj = lambda i: tag(i, "adj")

PUNCT = set("，。？！、：")
NUMCH = set("零一二三四五六七八九十两几")
MW = {59, 9, 88, 103, 104, 286, 442, 452, 403, 365}       # 个 本 件 口 块 只 条 位 名 间
QW = {181, 180, 133, 132, 130, 131, 134}                   # 什么 谁 哪儿 哪里 哪 哪个 哪些
TIME = {93, 128, 296, 231, 274, 216, 229, 177, 290, 92, 127, 167, 4}
DIRS = {317, 319, 347, 349, 360, 361, 371, 372, 424, 426, 457, 459, 417}

def at(i, ids): return [k for k, x in enumerate(i) if x in ids]

def r_shi(z, i):
    if r_shide(z, i): return None
    return at(i, {187}) or None
def r_shide(z, i):
    last = max((k for k, t in enumerate(z) if t not in PUNCT), default=-1)
    if last < 0 or i[last] != 29: return None
    ks = [k for k in at(i, {187}) if k < last - 1]
    if not ks: return None
    k = ks[-1]
    between = range(k + 1, last)
    if any(z[j] in PUNCT for j in between) or i[k + 1] == 60: return None
    if any(is_v(i[j]) and i[j] not in (187, 262) for j in between): return [k, last]
    return None
def r_hen(z, i):
    out = [k for k in at(i, {78}) if k + 1 < len(i) and is_adj(i[k + 1])]
    return out + [k + 1 for k in out] or None
def r_de(z, i):
    return [k for k in at(i, {29}) if k + 1 < len(i) and (is_n(i[k + 1]) or z[k + 1] in ("杯",))] or None
def r_qw(z, i):
    if 114 in i or z[-1] != "？": return None
    return at(i, QW) or None
def r_measure(z, i):
    out = []
    for k in range(len(z) - 1):
        if (z[k] in NUMCH or i[k] in {278, 135, 130}) and (i[k + 1] in MW or z[k + 1] == "杯"):
            out += [k, k + 1]
    return out or None
def r_dates(z, i):
    out = [k for k in at(i, {268, 75, 32, 54}) if k > 0 and z[k - 1] in NUMCH]
    out += [k for k in at(i, {6}) if k > 0 and i[k - 1] == 32]
    return out or None
def r_time(z, i):
    ks = [k for k in at(i, TIME) if k <= 2]
    if ks and any(is_v(x) for x in i[ks[0] + 1:]): return ks[:1]
    return None
def r_followed_by_verb(ids):
    def f(z, i):
        return [k for k in at(i, ids) if k + 1 < len(i) and is_v(i[k + 1])] or None
    return f
def r_zai_place(z, i):
    return [k for k in at(i, {270}) if k + 1 < len(i) and (is_n(i[k + 1]) or is_pron(i[k + 1]) or z[k + 1] == "北京")
            and not is_v(i[k + 1])] or None
def r_zai_prog(z, i):
    out = at(i, {285})
    out += [k for k in at(i, {270}) if k + 1 < len(i) and is_v(i[k + 1]) and not is_n(i[k + 1])]
    return out or None
def r_tai(z, i):
    t = at(i, {205}); l = at(i, {107})
    if t and any(x > t[0] for x in l): return [t[0], min(x for x in l if x > t[0])]
    return None
def r_anota(z, i):
    return [j for k in at(i, {12}) if 0 < k < len(z) - 1 and z[k - 1] == z[k + 1] for j in (k - 1, k, k + 1)] or None
def r_le_done(z, i):
    return [k for k in at(i, {107}) if k > 0 and is_v(i[k - 1]) and k + 1 < len(z) and z[k + 1] not in PUNCT] or None
def r_le_change(z, i):
    return [k for k in at(i, {107}) if k + 1 < len(z) and z[k + 1] in PUNCT] or None
def r_qu_place(z, i):
    out = []
    for k in at(i, {166, 105}):
        if k + 2 < len(i) and (is_n(i[k + 1]) or z[k + 1] == "北京") and not is_v(i[k + 1]) and is_v(i[k + 2]):
            out += [k, k + 2]
    return out or None
def r_gen(z, i):
    out = at(i, {344})
    if 472 in i and 77 in i and i.index(77) < i.index(472): out += [i.index(77), i.index(472)]
    return out or None
def r_cong(z, i):
    ks = at(i, {323})
    if not ks: return None
    return ks + [k for k in at(i, {28}) if k > ks[0]]
def r_result(z, i):
    out = []
    for k in at(i, {447, 325, 28, 70}):
        if k == 0 or not is_v(i[k - 1]): continue
        if i[k] == 70 and i[k - 1] not in (492, 298, 455, 239): continue   # 好 only after 准备/做/洗/写
        if i[k] == 28 and 323 in i: continue                               # 从…到 is not a result
        if i[k] == 28 and i[k - 1] == 164: continue                         # 请到 = please come to
        out += [k - 1, k]
    return out or None
def r_ci(z, i):
    return [j for k in at(i, {322}) if k > 0 and z[k - 1] in NUMCH for j in (k - 1, k)] or None
def r_ids(*ids):
    s = set(ids)
    return lambda z, i: at(i, s) or None

# (key, level, step, short label, English name, pattern, explanation, tip, rule)
P = [
 ("shi", 1, 1, "A 是 B", "is / am / are", "A + 是 + B",
  "是 links two nouns or pronouns: 我是学生 (I'm a student), 这是我的书. It is not used before adjectives.",
  "Say 我很忙 (I'm busy), not 我是忙.", r_shi),
 ("ma", 1, 2, "…吗？", "yes/no questions", "statement + 吗？",
  "Add 吗 to the end of a statement to make a yes/no question. The word order stays the same: 你是学生 → 你是学生吗？", None, r_ids(114)),
 ("bu", 1, 3, "不", "not", "不 + [verb / adj.]",
  "不 goes before a verb or adjective to say 'not' for the present, the future and habits: 我不喝咖啡, 今天不冷.",
  "Before a 4th tone, 不 is said bú: 不是 búshì. For 'didn't' and with 有, use 没 instead.", r_ids(12)),
 ("hen", 1, 4, "很 + adj.", "adjective sentences", "[subject] + 很 + [adj.]",
  "A plain statement with an adjective usually needs 很 (or another word like 太, 真, 非常): 我很好, 他的房间很大. Here 很 is weak, closer to 'is' than 'very'.",
  None, r_hen),
 ("de", 1, 5, "的", "possession and description", "[describer] + 的 + [noun]",
  "的 joins a describing word to the noun after it: 我的书 (my book), 红色的衣服 (red clothes), 妈妈做的菜 (the food Mom makes).",
  "With family and home, 的 is often dropped: 我妈妈, 我家.", r_de),
 ("qw", 1, 6, "什么 / 谁 / 哪儿", "question words stay in place", "… [question word] …？",
  "Question words go exactly where the answer goes, so the order doesn't change: 你叫什么？→ 我叫…; 他是谁？→ 他是我哥哥. Don't add 吗.", None, r_qw),
 ("yedou", 1, 7, "也 / 都", "also / all", "[subject] + 也 / 都 + [verb]",
  "也 (also, too) and 都 (all, both) go after the subject and before the verb, never at the end: 我也是学生, 我们都喜欢他.", None, r_ids(252, 40)),
 ("mw", 1, 8, "一个 · 三本", "number + measure word", "[number] + [measure word] + [noun]",
  "Between a number (or 这, 那, 哪) and a noun, Chinese needs a measure word: 一个人, 三本书, 这件衣服. 个 is the general one; others match the thing: 本 for books, 件 for clothes, 只 for animals, 口 for family members.",
  None, r_measure),
 ("liang", 1, 9, "两 vs 二", "two", "两 + [measure word]",
  "Before a measure word, 'two' is 两: 两个人, 两本书. Use 二 when counting, inside bigger numbers and in dates: 二十, 二号.", None, r_ids(110, 48)),
 ("ne", 1, 10, "…呢？", "what about…? / where is…?", "[noun] + 呢？",
  "After a statement, 'noun + 呢？' asks 'and what about…?': 我很好，你呢？ On its own, it asks where something is: 我的手机呢？",
  "At the end of a statement, 呢 can also show an action is going on: 他在睡觉呢.", r_ids(143)),
 ("he", 1, 11, "和", "and (between nouns)", "A + 和 + B",
  "和 joins nouns and pronouns: 我和妈妈, 面包和牛奶. It doesn't join verbs or whole sentences.", None, r_ids(77)),
 ("you", 1, 12, "有 / 没有", "have; there is", "有 / 没有 + [noun]",
  "有 means 'have' and also 'there is / there are': 我有一个哥哥, 这儿有超市吗？ The negative is always 没有.",
  "Never say 不有.", r_ids(262, 121)),
 ("zaiplace", 1, 13, "在 + place", "at / in a place", "在 + [place]",
  "在 + place says where someone or something is: 我在家. Before another verb, it says where the action happens: 他在学校学习.", None, r_zai_place),
 ("dates", 1, 14, "九月一号 · 八点半", "dates and clock time", "月 → 号 → 点 → 分",
  "Times and dates go from big to small: 九月一号 (September 1st), 八点半 (8:30), 七点五十分 (7:50). 号 is the everyday word for the date; 日 is used in writing.",
  None, r_dates),
 ("xiangyao", 1, 15, "想 / 要 + verb", "want to; going to", "想 / 要 + [verb]",
  "想 + verb is 'would like to': 我想喝茶. 要 + verb is stronger, 'want to, need to, will': 我要去北京, 你要多休息.", None, r_followed_by_verb({232, 251})),
 ("dont", 1, 16, "不要 / 别", "don't …", "不要 / 别 + [verb]",
  "不要 or 别 before a verb tells someone not to do something: 不要说话, 别走！ Add 了 at the end to mean 'stop doing it': 别上网了.", None, r_ids(14, 310)),
 ("ba", 1, 17, "…吧", "let's… / …, right?", "… + 吧",
  "吧 at the end softens a sentence. It makes a suggestion (我们走吧, let's go) or asks to confirm a guess (你是新同学吧？ you're the new classmate, right?).", None, r_ids(3)),
 ("time", 1, 18, "明天 + verb", "time words come first", "[time] + [verb]",
  "Time words go before the verb, either at the start or right after the subject: 明天我去北京 / 我明天去北京. They never go at the end like in English.", None, r_time),
 ("can", 1, 19, "会 / 能 / 可以", "can", "会 / 能 / 可以 + [verb]",
  "会 is 'can' for a skill you learned: 我会说汉语. 能 is 'able to' in this situation: 他病了，不能上班. 可以 is 'may', it's allowed: 我可以进来吗？ 会 also means 'will': 明天会下雨.",
  None, r_ids(81, 144, 101)),
 ("jiduoshao", 1, 20, "几 / 多少", "how many", "几 + [measure word] / 多少",
  "几 asks about a small number, usually under ten, and needs a measure word: 你家有几口人？ 多少 is for any amount and can drop the measure word: 多少钱？", None, r_ids(84, 46)),
 ("taile", 1, 21, "太…了", "too / so …", "太 + [adj.] + 了",
  "太…了 says something is too much (太贵了, too expensive) or, for good things, really great (太好了！).", None, r_tai),
 ("quplace", 1, 22, "去 + place + verb", "go somewhere to do something", "去 / 来 + [place] + [verb]",
  "To say why you're going, put the place first and then the activity: 我去超市买东西 (I go to the supermarket to buy things), 请来我家吃饭.", None, r_qu_place),
 ("zaiprog", 1, 23, "在 / 正在 + verb", "be doing (in progress)", "在 / 正在 + [verb] (+ 呢)",
  "在 or 正在 before a verb shows the action is happening now: 他在上课, 我正在吃饭. 呢 can be added at the end: 他在睡觉呢.", None, r_zai_prog),
 ("di", 1, 24, "第 + number", "first, second…", "第 + [number] (+ [measure word])",
  "第 before a number turns it into an order: 第一 (first), 第二个 (the second one), 第一次 (the first time).", None, r_ids(30)),
 ("gei", 1, 25, "给", "give; for / to someone", "给 + [person] + [verb]",
  "给 means 'give' (请给我一杯水). Before a person and another verb, it shows who the action is for or to: 我给妈妈打电话 (I call Mom).", None, r_ids(60)),
 ("zenme", 1, 26, "怎么 / 怎么样", "how", "怎么 + [verb] / … 怎么样？",
  "怎么 + verb asks how to do something: 去医院怎么走？ It can also mean 'how come': 你怎么不吃？ 怎么样 asks 'how is it?' or makes a suggestion: 我们明天去，怎么样？", None, r_ids(275, 276)),
 ("wang", 2, 27, "往 + direction", "toward", "往 + [direction] + [verb]",
  "往 + a direction + verb gives directions: 往前走 (go straight ahead), 往左走 (go left).", None, r_ids(449)),
 ("li", 2, 28, "离", "distance from", "A + 离 + B + 远 / 近",
  "To say how far A is from B, use 离: 我家离学校很近, 机场离这儿很远.", "Don't use 从 for distance.", r_ids(388)),
 ("congdao", 2, 29, "从…到…", "from … to …", "从 + A + 到 + B",
  "从 marks where or when something starts, 到 where or when it ends: 从八点到五点, 从我家到学校.", None, r_cong),
 ("meidou", 2, 30, "每…都", "every", "每 + [measure word] + [noun] + 都 …",
  "每 + measure word + noun means 'every', and 都 usually comes before the verb: 每个人都很高兴, 他每天都跑步.", None, r_ids(398)),
 ("genyiqi", 2, 31, "跟…一起", "together with", "跟 / 和 + [person] + 一起 + [verb]",
  "To say who you do something with, use 跟 or 和 + person + 一起 before the verb: 我跟你一起去, 我和朋友一起去旅游.", None, r_gen),
 ("bit", 1, 32, "一下 · 一点儿 · 有点儿", "a bit", "[verb] + 一下 / [adj.] + 一点儿 / 有点儿 + [adj.]",
  "Verb + 一下 makes an action short and polite: 请等一下. 一点儿 means 'a little' and comes after: 请慢一点儿. 有点儿 comes before an adjective, usually for something unwelcome: 有点儿冷.",
  None, r_ids(258, 260, 264)),
 ("zai", 1, 33, "再", "again; then", "再 + [verb]",
  "再 means 'again' for something that hasn't happened yet: 请再说一次, 明天再来吧. It also means 'and then': 我们吃了饭再去.",
  "For 'again' about the past, Chinese uses 又, which you'll meet later.", r_ids(269)),
 ("lechange", 1, 34, "…了。", "now / has become", "… + 了。",
  "了 at the end of a sentence marks a change or a new situation: 下雨了 (it's raining now), 我儿子九岁了 (my son is nine now), 我知道了 (now I know).", None, r_le_change),
 ("anota", 1, 35, "A 不 A？", "choice questions", "[A] + 不 + [A]？",
  "Say a verb or adjective, then 不, then the same word again, to ask a yes/no question without 吗: 你累不累？ 他是不是你哥哥？", None, r_anota),
 ("ledone", 1, 36, "verb + 了", "completed action", "[verb] + 了 + …",
  "了 right after a verb shows the action is completed: 我买了一本书, 我吃了两个鸡蛋.",
  "To say it didn't happen, use 没(有) and drop 了: 我没买.", r_le_done),
 ("haishi", 2, 37, "还是", "A or B? (questions)", "A + 还是 + B？",
  "In a question that offers a choice, 'or' is 还是: 你喝茶还是咖啡？ 还是 can also mean 'had better': 我们还是坐地铁吧.", None, r_ids(351)),
 ("bi", 2, 38, "比", "comparing", "A + 比 + B + [adj.] (+ amount)",
  "A 比 B + adjective compares two things: 他比我高. Put how much at the end: 他比我大三岁.",
  "Don't put 很 in a 比 sentence: 他比我高, not 他比我很高.", r_ids(308)),
 ("yinwei", 2, 39, "因为…所以…", "because … so …", "因为 …，所以 …",
  "因为 gives the reason and 所以 the result. Use both or just one: 因为下雨，我没有出去 / 我生病了，所以没有去上班.", None, r_ids(475, 438)),
 ("suiran", 2, 40, "虽然…但是…", "although …", "虽然 …，但是 …",
  "Chinese says 'although … but …' with both parts: 虽然很累，但是我很高兴. 但是 or 但 alone simply means 'but'.", None, r_ids(437, 330, 329)),
 ("guo", 2, 41, "verb + 过", "have ever done", "[verb] + 过",
  "过 after a verb means you've had the experience at some time: 我去过中国, 我吃过饺子.",
  "The negative is 没(有) + verb + 过: 我没有看过这个电影.", r_ids(350)),
 ("kuaiyao", 2, 42, "快要…了", "about to", "快要 + … + 了",
  "快要 + verb or adjective + 了 means something is about to happen: 快要下雨了, 电影快要开始了.", None, r_ids(385)),
 ("yijing", 2, 43, "已经…了", "already", "已经 + … + 了",
  "已经 means 'already' and usually has 了 at the end: 他已经走了, 已经十二点了.", None, r_ids(471)),
 ("ci", 2, 44, "verb + 两次", "how many times", "[verb] + [number] + 次",
  "次 counts how many times something happens: 我去过北京两次, 请再说一次, 一个星期打三次篮球.", None, r_ci),
 ("rang", 2, 45, "让", "let / make someone do", "让 + [person] + [verb]",
  "让 + person + verb means let, ask or make someone do something: 妈妈不让我出去, 老师让我们写汉字.", None, r_ids(421)),
 ("jiu", 2, 46, "就", "as early as; right away", "… + 就 + [verb]",
  "就 stresses that something happens early, soon or easily: 他八点就到了, 我就来！ It also means 'right, exactly': 我家就在学校旁边.", None, r_ids(375)),
 ("dedegree", 2, 47, "verb + 得 + …", "how well / how fast", "[verb] + 得 + [comment]",
  "To comment on how an action is done, add 得 after the verb: 他跑得很快, 她唱得非常好听. With an object, put the object first: 他汉语说得很好.", None, r_ids(331)),
 ("result", 2, 48, "verb + 完 / 到 / 错", "result of an action", "[verb] + 完 / 到 / 错 / 好",
  "A second word after the verb tells the result: 吃完 (finish eating), 找到 (find), 写错 (write wrongly), 准备好 (get ready).",
  "The negative uses 没: 我没找到.", r_result),
 ("direction", 2, 49, "进来 · 出去 · 回来", "come in, go out…", "[verb] + 来 / 去",
  "来 after a movement verb means toward the speaker, 去 away from the speaker: 进来 (come in), 出去 (go out), 回来 (come back), 上去 (go up).", None, r_ids(*DIRS)),
 ("zhe", 2, 50, "verb + 着", "ongoing state", "[verb] + 着",
  "着 after a verb describes a state that continues: 门开着呢 (the door is open). It also shows how something is done: 他笑着说 (he said with a smile).", None, r_ids(489)),
 ("deadv", 2, 51, "adj. + 地 + verb", "…ly (how it's done)", "[adj.] + 地 + [verb]",
  "地 goes after an adjective to describe how an action is done, before the verb: 他高兴地说 (he said happily).",
  "Compare 得, which comes after the verb: 他说得很好.", r_ids(332)),
 ("shide", 1, 52, "是…的", "stress when, where, how", "是 + [when / where / how] + [verb] + 的",
  "For something that already happened, 是…的 puts the focus on when, where, how or who: 我是去年来的, 我们是在大学认识的, 饺子是妈妈做的.", None, r_shide),
]


# Short meanings shown on grammar chips (1-3 words).
CHIP = {
 "shi": "is / am / are", "ma": "yes/no question", "bu": "not", "hen": "very", "de": "'s / of",
 "qw": "question words", "yedou": "also / all", "mw": "measure words", "liang": "two", "ne": "what about…?",
 "he": "and", "you": "have / there is", "zaiplace": "at / in", "dates": "dates and times", "xiangyao": "want to",
 "dont": "don't", "ba": "let's / …, right?", "time": "time first", "can": "can", "jiduoshao": "how many",
 "taile": "too / so", "quplace": "go … to do", "zaiprog": "be doing", "di": "first, second…", "gei": "for / to",
 "zenme": "how", "wang": "toward", "li": "distance from", "congdao": "from … to", "meidou": "every",
 "genyiqi": "together with", "bit": "a bit", "zai": "again", "lechange": "now (change)", "anota": "… or not?",
 "ledone": "did (done)", "haishi": "or?", "bi": "than", "yinwei": "because … so", "suiran": "although",
 "guo": "have ever", "kuaiyao": "about to", "yijing": "already", "ci": "times", "rang": "let / make",
 "jiu": "right away", "dedegree": "how well", "result": "result", "direction": "come / go", "zhe": "ongoing state",
 "deadv": "…ly", "shide": "it was … that",
}
BANDS = [(17, "Starter"), (35, "Core"), (99, "Stretch")]
steps = sorted(p[2] for p in P)
assert steps == list(range(1, len(P) + 1)), "steps must be 1..N with no gaps"
assert len({p[0] for p in P}) == len(P)
assert set(CHIP) == {p[0] for p in P}, "every point needs a chip meaning"
import os
VI_PATH = os.path.join(os.path.dirname(out_path) or ".", "grammar_vi.json")
VI = json.load(open(VI_PATH, encoding="utf-8")) if os.path.exists(VI_PATH) else {}
if VI:
    assert set(VI) == {p[0] for p in P}, f"grammar_vi.json keys differ: {set(VI) ^ {p[0] for p in P}}"
    for k, v in VI.items():
        assert {"name", "gloss", "pattern", "text", "tip"} <= set(v) <= {"name", "gloss", "pattern", "text", "tip", "short"} and v["name"] and v["gloss"] and v["text"], k

points, report = [], []
for key, lv, step, short, name, pattern, text, tip, rule in P:
    matches = []
    for n, s in enumerate(bank):
        z, i = s["z"].split("|"), s["i"]
        ks = rule(z, i)
        if ks:
            matches.append((len("".join(z)), n, sorted(set(ks))))
    matches.sort()
    band = next(b for limit, b in BANDS if step <= limit)
    points.append({"key": key, "lv": lv, "step": step, "band": band, "short": short, "name": name, "gloss": CHIP[key],
                   "pattern": pattern, "text": text, "tip": tip, "total": len(matches),
                   "ex": [[n, ks] for _, n, ks in matches[:40]], **({"vi": VI[key]} if VI else {})})
    report.append((step, key, lv, band, len(matches)))

json.dump(points, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
lv_count = Counter(p["lv"] for p in points)
band_count = Counter(p["band"] for p in points)
print(f"{len(points)} points  HSK1={lv_count[1]} HSK2={lv_count[2]}  bands={dict(band_count)}")
few = [(k, c) for _, k, _, _, c in report if c < 3]
print("points with fewer than 3 examples:", few or "none")
print("examples per point:", " ".join(f"{k}:{c}" for _, k, _, _, c in sorted(report)))
