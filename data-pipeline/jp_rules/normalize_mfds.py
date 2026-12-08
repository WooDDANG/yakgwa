"""Normalize the MFDS drug permit API pages (raw/mfds-*) into normalized/mfds_*.csv.

Outputs
  mfds_products.csv             one row per ITEM_SEQ (permit detail), with unit total and a derived dosage-form class
  mfds_ingredients.csv          one row per MFDS ingredient code (M-code): Korean name, English name, salt, base name
  mfds_product_ingredients.csv  product x ingredient x amount (deduplicated across package variants)
  mfds_dosage.csv               dosage text (UD) and the adult max daily dose when it parses unambiguously

English names per M-code are not given directly: the API gives one slash-joined English string per product,
in an order that does not follow the Korean list. They are resolved from single-ingredient products first, then
by elimination in multi-ingredient products, repeated until nothing changes. Every derived value carries its method.

Run: python -I data-pipeline/jp_rules/cli.py normalize-mfds
"""

import csv
import glob
import html
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path


def latest_date(root, source):
    """raw/<source>/ 아래 가장 최근 날짜 폴더 이름."""
    dates = sorted(p.name for p in (Path(root) / "raw" / source).iterdir() if p.is_dir())
    if not dates:
        raise FileNotFoundError(source)
    return dates[-1]


def pages(root, source, date=None):
    """식약처 API 쪽 파일을 이름 순서대로 읽어 (항목, 작업 폴더 기준 경로)를 낸다."""
    root = Path(root)
    date = date or latest_date(root, source)
    for f in sorted(glob.glob(str(root / "raw" / source / date / "page-*.json"))):
        with open(f, encoding="utf-8") as fh:
            items = json.load(fh)["body"]["items"]
        for it in items:
            yield it, str(Path(f).relative_to(root))


def nfkc(s):
    return unicodedata.normalize("NFKC", s or "").strip()


# ---------- unit total ("1정(220mg) 중", "1정615.04밀리그램", "이 약 100mL 중") ----------
UNIT_WORDS = {
    "밀리그램": "mg",
    "mg": "mg",
    "그램": "g",
    "g": "g",
    "밀리리터": "mL",
    "ml": "mL",
    "mL": "mL",
    "리터": "L",
    "마이크로그램": "ug",
    "μg": "ug",
    "㎎": "mg",
    "㎖": "mL",
}


def parse_unit_total(text):
    t = nfkc(text).replace(" ", "")
    m = re.search(
        r"1(정|캡슐|캅셀|연질캡슐|환|포|병|관|매|개|앰플|바이알|g|그램)\(?(\d+(?:\.\d+)?)(밀리그램|mg|그램|g|밀리리터|mL|ml)\)?",
        t,
    )
    if m:
        return m.group(1), float(m.group(2)), UNIT_WORDS[m.group(3)], "unit_with_weight"
    m = re.search(r"(?:이약)?(\d+(?:\.\d+)?)(밀리리터|mL|ml|그램|g|밀리그램|mg)중", t)
    if m:
        return None, float(m.group(1)), UNIT_WORDS[m.group(2)], "per_quantity"
    m = re.search(r"1(정|캡슐|캅셀|연질캡슐|환|포|매|개|앰플|바이알|병|관)중?", t)
    if m:
        return m.group(1), None, None, "unit_without_weight"
    return None, None, None, "unparsed"


# ---------- dosage form class from product name and appearance ----------
FORM_RULES = [  # (class, external_24_rule_applies, regex on name, regex on chart)
    (
        "injection",
        0,
        r"(주사|주$|주\(|주\d|앰플|바이알|프리필드|펜주)",
        r"(주사|앰플|바이알|프리필드|주입)",
    ),
    ("suppository", 0, r"(좌제|좌약|좌정|좌$)", r"좌제"),
    ("vaginal", 0, r"(질정|질좌|질용|질연질)", r"질정|질좌제"),
    ("troche", 0, r"(트로키|트로치)", r"트로키|트로치"),
    ("sublingual", 0, r"설하", r"설하"),
    ("buccal", 0, r"(버칼|구강붙임)", r"버칼|구강"),
    ("gum", 0, r"(껌|검$)", r"껌"),
    ("eye", 1, r"(점안|안약|안연고|아이드롭|아이겔)", r"점안|안연고"),
    ("ear", 1, r"점이", r"점이"),
    ("nasal", 1, r"(점비|비강|나잘|코스프레이)", r"점비|비강"),
    (
        "patch",
        1,
        r"(패취|패치|플라스타|플라스터|카타플라스마|파프|첩부)",
        r"(패취|패치|플라스타|첩부|카타플라스마)",
    ),
    (
        "topical",
        1,
        r"(연고|크림|겔$|겔\(|젤$|젤\(|로션|외용|린스|샴푸|스프레이|에어로솔|폼$|액\(외용|도포|바르는|파우더$)",
        r"(연고|크림|겔제|젤제|로션|외용|도포|에어로솔|스프레이)",
    ),
    ("tablet", 0, r"(정$|정\d|정\(|서방정|필름코팅정|츄어블정|발포정|구강붕해정|정제$)", r"정제"),
    ("capsule", 0, r"(캡슐|캅셀|카프셀)", r"캡슐|캅셀"),
    (
        "oral_liquid",
        0,
        r"(시럽|현탁|내용액|드링크|액$|액\(|엑스$|에스$|건조시럽)",
        r"(시럽|현탁|액제|액상)",
    ),
    ("powder_granule", 0, r"(산$|산\(|과립|분말|산제|가루|세립)", r"(산제|과립|분말|가루)"),
    ("pill", 0, r"(환$|환\()", r"환제"),
]


def dosage_form(name, chart):
    n = nfkc(re.sub(r"\(수출명.*?\)", "", name or ""))
    base = re.sub(r"\(.*?\)", "", n)
    for cls, ext, rn, rc in FORM_RULES:
        if re.search(rn, base) or re.search(rn, n):
            return (
                cls,
                ext,
                f"name:{re.search(rn, base) and re.search(rn, base).group(0) or re.search(rn, n).group(0)}",
            )
    for cls, ext, rn, rc in FORM_RULES:
        m = re.search(rc, nfkc(chart))
        if m:
            return cls, ext, f"chart:{m.group(0)}"
    return "unknown", 0, ""


# ---------- salt and base name ----------
SALT_EN = (
    r"(hydrochloride|hcl|dihydrochloride|hydrobromide|sulfate|sulphate|bisulfate|tartrate|bitartrate|hydrogen tartrate|"
    r"phosphate|dihydrogen phosphate|maleate|fumarate|succinate|citrate|mesylate|mesilate|besylate|besilate|tosylate|"
    r"acetate|lactate|gluconate|nitrate|bromide|chloride|sodium|potassium|calcium|magnesium|disodium|hydrate|monohydrate|"
    r"dihydrate|trihydrate|hemihydrate|sesquihydrate|anhydrous|hyclate|pamoate|napsylate|camsylate|benzoate|"
    r"salicylate|stearate|oxalate|hydroxide|methylbromide|methylsulfate|tannate|resinate|polistirex|micronized|micronised)"
)


CATIONS = {
    "ammonium",
    "sodium",
    "potassium",
    "calcium",
    "magnesium",
    "zinc",
    "ferrous",
    "ferric",
    "aluminum",
    "aluminium",
    "lithium",
    "barium",
    "silver",
    "copper",
    "hydrogen",
}
PREFIX_SALT = (
    r"^(sodium|potassium|calcium|magnesium|disodium|dipotassium|anhydrous|dried|light|heavy)\s+"
)


def base_name_en(en):
    """Free-base (parent) name used for matching: strips salt and hydrate words. Returns (base, salt_part).
    Inorganic salts whose 'base' would be a bare cation (ammonium chloride, sodium chloride) are kept whole."""
    full = re.sub(r"\s+", " ", re.sub(r"\(.*?\)", " ", nfkc(en).lower())).strip()
    s = re.sub(r"^(dl|d|l)-", "", full)
    removed = []
    prev = None
    while prev != s:
        prev = s
        m = re.search(r"\s+" + SALT_EN + r"\s*$", s)
        if m and s[: m.start()].strip():
            removed.insert(0, m.group(1))
            s = s[: m.start()].strip()
        m = re.match(PREFIX_SALT, s)
        if m and s[m.end() :].strip():
            removed.insert(0, m.group(1))
            s = s[m.end() :].strip()
    if s in CATIONS:
        return full, ""
    if s.endswith("ate") and removed and removed[0] in CATIONS | {"disodium", "dipotassium"}:
        s = (
            s[:-3] + "ic acid"
        )  # sodium valproate -> valproic acid, sodium phenylacetate -> phenylacetic acid
    return s, " ".join(removed)


# ---------- Hangul romanization (for assigning English names to codes the elimination left open) ----------
_L = [
    "g",
    "kk",
    "n",
    "d",
    "tt",
    "r",
    "m",
    "b",
    "pp",
    "s",
    "ss",
    "",
    "j",
    "jj",
    "ch",
    "k",
    "t",
    "p",
    "h",
]
_V = [
    "a",
    "ae",
    "ya",
    "yae",
    "eo",
    "e",
    "yeo",
    "ye",
    "o",
    "wa",
    "wae",
    "oe",
    "yo",
    "u",
    "wo",
    "we",
    "wi",
    "yu",
    "eu",
    "ui",
    "i",
]
_T = [
    "",
    "k",
    "k",
    "k",
    "n",
    "n",
    "n",
    "t",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "l",
    "m",
    "p",
    "p",
    "t",
    "t",
    "ng",
    "t",
    "t",
    "k",
    "t",
    "p",
    "t",
]
KR_SALT = (
    r"(염산염|염산|브롬화수소산염|황산염|황산|인산염|인산|타르타르산염|주석산|시트르산염|구연산|말레산염|말레인산|푸마르산염|"
    r"숙신산염|메실산염|베실산염|아세트산염|초산|나트륨|칼륨|칼슘|마그네슘|수화물|이수화물|무수물|\(미분화\)|미분화)"
)


def romanize(kr):
    out = []
    for ch in kr:
        o = ord(ch) - 0xAC00
        if 0 <= o < 11172:
            out.append(_L[o // 588] + _V[(o % 588) // 28] + _T[o % 28])
        elif ch.isascii() and ch.isalnum():
            out.append(ch.lower())
    return "".join(out)


def kr_base(kr):
    prev, s = None, nfkc(kr)
    while prev != s:
        prev = s
        s = re.sub("^" + KR_SALT, "", re.sub(KR_SALT + "$", "", s))
    return s


def sound(s):
    s = (
        s.lower()
        .replace("ph", "p")
        .replace("th", "t")
        .replace("c", "k")
        .replace("f", "p")
        .replace("v", "b")
        .replace("x", "ks")
    )
    s = (
        s.replace("l", "r")
        .replace("g", "k")
        .replace("d", "t")
        .replace("b", "p")
        .replace("j", "z")
        .replace("ch", "z")
    )
    return re.sub(r"[aeiouyw\W\d]", "", s)


# ---------- dosage (UD): adult max daily dose ----------
def ud_text(xml):
    parts = re.findall(r"CDATA\[(.*?)\]\]", xml or "", re.S)
    if not parts:
        parts = re.findall(r'title="([^"]+)"', xml or "")
    return "\n".join(html.unescape(nfkc(p)) for p in parts if nfkc(p))


NUM = r"(\d+/\d+|\d+(?:\.\d+)?)"
UNIT_RX = r"(정|캡슐|캅셀|연질캡슐|포|환|[mM][lL]|밀리리터|mg|밀리그램|μg|ug|마이크로그램|g|그램|매|병|방울|스푼|회분|I\.?U\.?|단위)"
UNIT_NORM = {
    "ml": "mL",
    "밀리리터": "mL",
    "그램": "g",
    "밀리그램": "mg",
    "캅셀": "캡슐",
    "연질캡슐": "캡슐",
    "μg": "ug",
    "마이크로그램": "ug",
    "i.u.": "IU",
    "iu": "IU",
    "i.u": "IU",
    "단위": "IU",
}
RANGE = NUM + r"(?:\s*~\s*" + NUM + r")?"
CHILD = r"(소아|어린이|유아|영아|신생아|세\s*미만|세\s*이하|\d+\s*~\s*\d+\s*세|\d+\s*개월)"


def num(s):
    if "/" in s:
        a, b = s.split("/")
        return float(a) / float(b)
    return float(s)


def hi(m, k=1):
    """Upper end of a RANGE match starting at group k."""
    return num(m.group(k + 1) or m.group(k))


def unit(u):
    return UNIT_NORM.get(u.lower(), u)


def clean_ud(text):
    t = re.sub(r"<[^>]+>", " ", text)
    t = t.replace("∼", "~").replace("〜", "~").replace("～", "~").replace("–", "~")
    t = re.sub(r"(?<=\d)\s*-\s*(?=\d)", "~", t)
    t = re.sub(r"(일일|하루)\s*", "1일 ", t)
    t = t.replace("밀리그람", "밀리그램").replace("캅셀", "캡슐")
    t = re.sub(
        r"(\d)\s+(?=[일회정포환]|캡슐|mg|g\b|mL|ml|밀리|그램)", r"\1", t
    )  # "1 일 2 회" -> "1일2회"
    t = re.sub(r"(?<=[일회])\s+(?=\d)", "", t)
    return t


COUNT_UNITS = {"정", "캡슐", "포", "환", "매", "병", "방울", "스푼", "회분", "mL"}


MASS_MG = {"mg": 1.0, "g": 1000.0, "ug": 0.001}
SOLID = {"tablet", "capsule", "powder_granule", "pill", "troche", "sublingual", "buccal", "gum"}


def max_daily(
    text, n_ingredients=1, product_name="", form_class="", strength_mg=None, unit_kind=""
):
    """Adult maximum daily dose. Every regimen in the adult text yields a candidate daily amount; the answer is the
    largest candidate in the preferred unit (count units first: 정/캡슐/포/mL, which days-of-supply counts in).
    Returns (amount, unit, method) or (None, None, reason). method = '<strategy of the winner>' + '|n=<candidates>'.

    Candidate strategies, per sentence:
      daily_max_stated  1일 최대/총 X            daily_24h_limit  24시간 ... X ... 초과/까지
      per_dose_x_times  1회 X ... 1일 N회        daily_direct     1일 X (no 회 after)
      daily_divided     X를 1일 N회 분할 (=X)    dose_x_times     X(씩/을) ... 1일 N회 / 1일 N회 ... X씩
      weekly_single_dose X ... 주 1회           age_table_x_times '다음 1회 용량' table, adult row x times
    Combination products: mg/g figures are usually one component's dose, so only count/volume units are used."""
    t = clean_ud(text)
    lines = [l.strip() for l in t.split("\n") if l.strip()]
    adult = [
        l
        for l in lines
        if not re.search(CHILD, l) or re.search(r"(성인|15세\s*이상|12세\s*이상)", l)
    ]
    src = adult if adult else lines
    sentences = [x for l in src for x in re.split(r"(?<=[다요])\.\s*|\s/\s|;", l) if x.strip()]
    blob = " ".join(src)
    times_any = re.search(r"1일\s*" + RANGE + r"\s*회", blob)

    def ok(txt, u):
        u = unit(u)
        if "/" in txt and u not in COUNT_UNITS:
            return False
        return n_ingredients <= 1 or u in COUNT_UNITS

    cands = []

    def add(v, u, how, txt):
        if v and v > 0 and ok(txt, u):
            cands.append((unit(u), v, how))

    D = RANGE + r"\s*" + UNIT_RX
    for sn in sentences:
        for m in re.finditer(
            r"1일\s*(?:최대|총)\s*(?:투여량|투여용량|용량|복용량|사용량)?\s*(?:은|는|이|가)?\s*(?:최대\s*)?"
            + D
            + r"(?!\s*/?\s*\d*\s*회)",
            sn,
        ):
            add(hi(m), m.group(3), "daily_max_stated", m.group(0))
        for m in re.finditer(
            r"24시간\s*(?:동안|이내|내)?\s*(?:에)?\s*(?:최대\s*)?(?:총\s*)?"
            + D
            + r"(?=[^.]{0,12}?(?:초과|넘|까지))",
            sn,
        ):
            add(hi(m), m.group(3), "daily_24h_limit", m.group(0))
        tm = re.search(r"1일\s*" + RANGE + r"\s*회", sn)
        for m in re.finditer(r"1회\s*(?:[^\s\d]{0,12}\s*)?" + D, sn):
            if tm or times_any:
                add(
                    hi(m) * hi(tm or times_any),
                    m.group(3),
                    "per_dose_x_times" if tm else "per_dose_x_times_far",
                    m.group(0),
                )
        for m in re.finditer(
            r"1일\s*(?:투여량|용량|복용량)?\s*(?:은|는|으로)?\s*" + D + r"(?!\s*/?\s*\d*\s*회)", sn
        ):
            add(hi(m), m.group(3), "daily_direct", m.group(0))
        for m in re.finditer(
            D + r"[^.\d]{0,25}?1일\s*" + RANGE + r"\s*회\s*(?:로\s*|에\s*)?(?:나누어|분할|분복)", sn
        ):
            add(hi(m), m.group(3), "daily_divided", m.group(0)[: m.end(3) - m.start()])
        for m in re.finditer(
            D
            + r"\s*(?:씩|을|를)?[^.\d]{0,15}?1일\s*"
            + RANGE
            + r"\s*회(?!\s*(?:로\s*|에\s*)?(?:나누어|분할|분복))",
            sn,
        ):
            if not re.search(r"1회\s*$", sn[: m.start()]):
                add(
                    hi(m) * hi(m, 4), m.group(3), "dose_x_times", m.group(0)[: m.end(3) - m.start()]
                )
        for m in re.finditer(r"1일\s*" + RANGE + r"\s*회[^.]{0,40}?" + D + r"\s*(?:씩|을|를)", sn):
            if "1회" not in m.group(0):
                add(
                    hi(m, 3) * hi(m),
                    m.group(5),
                    "times_x_dose",
                    m.group(0)[m.start(3) - m.start() :],
                )
        for m in re.finditer(D + r"[^.]{0,20}?(?:주|1주일에)\s*1회", sn):
            add(hi(m), m.group(3), "weekly_single_dose", m.group(0))
        for m in re.finditer(r"(?:1?주|1주일에)\s*1회\s*(?:1회\s*)?" + D, sn):
            add(hi(m), m.group(3), "weekly_single_dose", m.group(0))
        hm = re.search(r"(\d+)\s*시간\s*(?:마다|간격)", sn)
        if hm and not tm and 0 < int(hm.group(1)) <= 24:
            for m in re.finditer(r"1회\s*(?:[^\s\d]{0,12}\s*)?" + D, sn):
                add(
                    hi(m) * (24 // int(hm.group(1))),
                    m.group(3),
                    "per_dose_x_hour_interval",
                    m.group(0),
                )
        if tm:
            for m in re.finditer(
                r"(?<!1회)(?<!1회\s)\b"
                + RANGE
                + r"\s*(정|캡슐|포|환)(?:씩)?\s*(?:을|를)?\s*(?:투여|복용|경구)",
                sn,
            ):
                if not re.search(r"1회\s*$", sn[: m.start()]):
                    add(hi(m) * hi(tm), m.group(3), "times_x_count", m.group(0))
    if times_any and re.search(r"(다음|아래)[^\n]{0,6}1회\s*(?:용량|량|권장용량)", t):
        for l in lines:
            if re.search(r"(성인|15세\s*이상|만\s*1[2-5]세\s*이상)", l) and not re.search(
                r"미만\s*$", l
            ):
                m = re.search(D, re.sub(r"\d+세", "", l))
                if m:
                    add(hi(m) * hi(times_any), m.group(3), "age_table_x_times", m.group(0))
    sp = re.search(
        r"(\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?)+)\s*(?:밀리그램|밀리그람|mg)", nfkc(product_name)
    )
    if n_ingredients > 1 and sp:
        own = [float(x) for x in sp.group(1).split("/")]
        for sn in sentences:
            tm = re.search(r"1일\s*" + RANGE + r"\s*회", sn)
            for m in re.finditer(
                r"(1회|1일)?[^\d/]{0,20}?(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)+)\s*(?:mg|밀리그램)",
                sn,
            ):
                pair = [float(x) for x in re.split(r"\s*/\s*", m.group(2))]
                if len(pair) != len(own) or not all(own):
                    continue
                ratios = [a / b for a, b in zip(pair, own)]
                n = ratios[0]
                if (
                    any(abs(r - n) > 1e-9 for r in ratios) or n != int(n) or n > 8
                ):  # same proportion = same product
                    continue
                if m.group(1) == "1회" and tm:
                    n *= hi(tm)
                elif m.group(1) != "1일" and not re.search(r"1일", sn[: m.start(2)][-25:]):
                    continue
                cands.append(
                    (
                        "정"
                        if "정" in product_name
                        else "캡슐"
                        if "캡슐" in product_name
                        else "정",
                        n,
                        "strength_pair_ratio",
                    )
                )

    def per_units(u, v):
        """Daily amount in this product's own units (tablets, capsules, ...), or None."""
        if u in ("정", "캡슐", "포", "환", "매", "병"):
            return v
        if u in MASS_MG and strength_mg and n_ingredients <= 1:
            return v * MASS_MG[u] / strength_mg
        return None

    # plausibility: a mass dose must be 1/4..24 units of this product (drops other drugs' doses in regimens)
    kept = []
    for u, v, how in cands:
        n = per_units(u, v)
        if n is not None and not (0.25 <= n <= 24):
            continue
        if u == "mL" and form_class in SOLID:
            continue
        kept.append((u, v, how))
    if kept:
        units = Counter(u for u, _, _ in kept)
        order = (
            ("mL", "포", "병", "정", "캡슐", "환", "매")
            if form_class not in SOLID
            else ("정", "캡슐", "포", "환", "매")
        )
        pref = next((u for u in order if u in units), None)
        if pref is None:
            pref = next((u for u in ("mg", "g", "ug") if u in units), units.most_common(1)[0][0])
        u, v, how = max((c for c in kept if c[0] == pref), key=lambda c: c[1])
        return v, u, f"{how}|n={len(kept)}", per_units(u, v)
    if cands:
        return None, None, "implausible_vs_strength", None
    if re.search(r"체중\s*k[gG]\s*당|mg/kg|/m2|/㎡|체표면적", blob):
        return None, None, "per_body_weight", None
    if n_ingredients > 1 and re.search(NUM + r"\s*(mg|g|밀리그램|그램)", blob):
        return None, None, "combination_component_doses_only", None
    if not re.search(NUM + r"\s*" + UNIT_RX, blob):
        return None, None, "no_amount_in_text", None
    return None, None, "unparsed", None


def num_or_none(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def main(root, date=None):
    root = Path(root)
    out = root / "normalized"
    out.mkdir(parents=True, exist_ok=True)
    listing = {it["ITEM_SEQ"]: it for it, _ in pages(root, "mfds-permit-list", date)}
    products, dosage, mat_rows = [], [], []
    main_codes = {}
    for it, path in pages(root, "mfds-permit-detail", date):
        seq = it["ITEM_SEQ"]
        totals = []
        mat_start = len(mat_rows)
        for grp in (it.get("MATERIAL_NAME") or "").split(";"):
            kv = dict(
                p.split(" : ", 1) if " : " in p else (p.strip(" :"), "") for p in grp.split("|")
            )
            if kv.get("성분명"):
                mat_rows.append(
                    (
                        seq,
                        nfkc(kv.get("총량")),
                        nfkc(kv["성분명"]),
                        nfkc(kv.get("분량")),
                        nfkc(kv.get("단위")),
                        nfkc(kv.get("규격")),
                    )
                )
                totals.append(nfkc(kv.get("총량")))
        total_text = (
            Counter(totals).most_common(1)[0][0] if totals else nfkc(it.get("TOTAL_CONTENT"))
        )
        unit, tw, twu, tmethod = parse_unit_total(total_text)
        cls, ext, fmethod = dosage_form(it.get("ITEM_NAME"), it.get("CHART"))
        lst = listing.get(seq, {})
        products.append(
            {
                "item_seq": seq,
                "item_name": nfkc(it.get("ITEM_NAME")),
                "item_eng_name": nfkc(it.get("ITEM_ENG_NAME")),
                "entp_name": nfkc(it.get("ENTP_NAME")),
                "etc_otc": it.get("ETC_OTC_CODE"),
                "narcotic_kind_kr": it.get("NARCOTIC_KIND_CODE") or "",
                "status": it.get("CANCEL_NAME"),
                "cancel_date": it.get("CANCEL_DATE") or "",
                "permit_date": it.get("ITEM_PERMIT_DATE"),
                "induty_type": it.get("INDUTY_TYPE"),
                "product_type": nfkc(lst.get("PRDUCT_TYPE")),
                "atc_code": it.get("ATC_CODE") or "",
                "chart": nfkc(it.get("CHART")),
                "unit_total_text": total_text,
                "unit_kind": unit or "",
                "unit_total_amount": tw if tw is not None else "",
                "unit_total_unit": twu or "",
                "unit_total_method": tmethod,
                "n_total_variants": len(set(totals)),
                "dosage_form_class": cls,
                "external_24_candidate": ext,
                "dosage_form_method": fmethod,
                "main_ingr_eng": nfkc(it.get("MAIN_INGR_ENG")),
                "source_path": path,
            }
        )
        main_codes[seq] = re.findall(r"\[(M\d+)\]([^|]+)", it.get("MAIN_ITEM_INGR") or "")
        ud = ud_text(it.get("UD_DOC_DATA"))
        n_ing = (
            len({r[2] for r in mat_rows[mat_start:]})
            or len(re.findall(r"\[M\d+\]", it.get("MAIN_ITEM_INGR") or ""))
            or 1
        )
        mine = mat_rows[mat_start:]
        strength = None
        if len({r[2] for r in mine}) == 1:
            q, uk = num_or_none(mine[0][3]), UNIT_WORDS.get(mine[0][4])
            if q and uk in ("mg", "g", "ug"):
                strength = q * {"mg": 1.0, "g": 1000.0, "ug": 0.001}[uk]
        amt, u, how, per_unit = (
            max_daily(ud, n_ing, it.get("ITEM_NAME") or "", cls, strength, unit or "")
            if ud
            else (None, None, "no_text", None)
        )
        dosage.append(
            {
                "item_seq": seq,
                "ud_text": ud[:4000],
                "max_daily_amount": amt if amt is not None else "",
                "max_daily_unit": u or "",
                "max_daily_units": round(per_unit, 4) if per_unit is not None else "",
                "unit_strength_mg": strength if strength else "",
                "parse_method": how,
            }
        )

    # ingredient rows: main-ingredients API gives M-code, amount and unit per product
    prod_ing = {}
    names_by_code = defaultdict(Counter)
    for it, path in pages(root, "mfds-main-ingredients", date):
        seq, code = it["ITEM_SEQ"], it.get("MTRAL_CODE")
        if not code:
            continue
        names_by_code[code][nfkc(it.get("MTRAL_NM"))] += 1
        key = (seq, code, it.get("TAMT_SEQ") or "1")
        prod_ing.setdefault(
            key,
            {
                "item_seq": seq,
                "m_code": code,
                "tamt_seq": it.get("TAMT_SEQ") or "1",
                "amount": nfkc(it.get("QNT")),
                "unit_kr": nfkc(it.get("INGD_UNIT_CD")),
                "ingredient_name_kr": nfkc(it.get("MTRAL_NM")),
                "source_path": path,
            },
        )
    have = {k[0] for k in prod_ing}
    fallback = 0
    for seq, total, name, qty, unit_kr, std in mat_rows:
        if seq in have:
            continue
        code = next(
            (c for c, n in main_codes.get(seq, []) if nfkc(n).lower() == name.lower()), None
        )
        if not code:
            continue
        key = (seq, code, "1")
        if key not in prod_ing:
            prod_ing[key] = {
                "item_seq": seq,
                "m_code": code,
                "tamt_seq": "1",
                "amount": qty,
                "unit_kr": unit_kr,
                "ingredient_name_kr": name,
                "source_path": "raw/mfds-permit-detail (MATERIAL_NAME)",
            }
            names_by_code[code][name] += 1
            fallback += 1

    # English name per M-code: single-ingredient products, then elimination
    prod_codes = defaultdict(set)
    for (seq, code, _), _r in prod_ing.items():
        prod_codes[seq].add(code)
    eng_parts = {
        p["item_seq"]: [nfkc(x) for x in p["main_ingr_eng"].split("/") if nfkc(x)] for p in products
    }
    en_votes = defaultdict(Counter)
    resolved, method = {}, {}
    changed, rnd = True, 0
    while changed and rnd < 6:
        changed, rnd = False, rnd + 1
        en_votes = defaultdict(Counter)
        for seq, codes in prod_codes.items():
            parts = eng_parts.get(seq) or []
            if len(set(parts)) != len(codes):
                continue
            unknown = [c for c in codes if c not in resolved]
            left = [p for p in parts if p not in {resolved[c] for c in codes if c in resolved}]
            if len(unknown) == 1 and len(left) == 1:
                en_votes[unknown[0]][left[0]] += 1
        for code, votes in en_votes.items():
            name, n = votes.most_common(1)[0]
            if n >= 1 and (len(votes) == 1 or n >= 2 * sum(votes.values()) / 3):
                resolved[code] = name
                method[code] = "single_ingredient" if rnd == 1 else f"elimination_round_{rnd}"
                changed = True
    # romanization pass: products whose remaining unknown codes and leftover English parts are equal in number
    import difflib

    rom_votes = defaultdict(Counter)
    for seq, codes in prod_codes.items():
        parts = eng_parts.get(seq) or []
        unknown = [c for c in codes if c not in resolved]
        left = [p for p in parts if p not in {resolved[c] for c in codes if c in resolved}]
        if not unknown or len(unknown) != len(left):
            continue
        for c in unknown:
            kr = sound(romanize(kr_base(names_by_code[c].most_common(1)[0][0])))
            scored = sorted(
                (
                    (difflib.SequenceMatcher(None, kr, sound(base_name_en(p)[0])).ratio(), p)
                    for p in left
                ),
                reverse=True,
            )
            if (
                scored
                and scored[0][0] >= 0.8
                and len(kr) >= 4
                and (len(scored) == 1 or scored[0][0] - scored[1][0] >= 0.2)
            ):
                rom_votes[c][scored[0][1]] += 1
    for c, v in rom_votes.items():
        resolved[c] = v.most_common(1)[0][0]
        method[c] = "romanization"
    ingredients = []
    for code, names in sorted(names_by_code.items()):
        en = resolved.get(code, "")
        base, salt = base_name_en(en) if en else ("", None)
        ingredients.append(
            {
                "m_code": code,
                "name_kr": names.most_common(1)[0][0],
                "name_en": en,
                "name_en_method": method.get(code, "unresolved"),
                "base_name_en": base,
                "salt_suffix_en": salt or "",
                "n_products": sum(1 for k in prod_ing if k[1] == code),
            }
        )

    def write(name, rows):
        with open(out / name, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)

    write("mfds_products.csv", products)
    write("mfds_product_ingredients.csv", list(prod_ing.values()))
    write("mfds_ingredients.csv", ingredients)
    write("mfds_dosage.csv", dosage)
    print(
        "products",
        len(products),
        "product_ingredients",
        len(prod_ing),
        "(detail fallback",
        fallback,
        ")",
        "ingredients",
        len(ingredients),
        "en resolved",
        sum(1 for i in ingredients if i["name_en"]),
    )
    print("unit_total_method", Counter(p["unit_total_method"] for p in products))
    print("dosage_form", Counter(p["dosage_form_class"] for p in products))
    print("max_daily", Counter(d["parse_method"] for d in dosage))
    return {
        "products": len(products),
        "product_ingredients": len(prod_ing),
        "ingredients": len(ingredients),
        "dosage": len(dosage),
    }
