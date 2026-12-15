"""식약처(MFDS) 품목 데이터의 단위·제형·성분명·로마자 변환 파서."""

from __future__ import annotations

import re
import unicodedata


def nfkc(s):
    return unicodedata.normalize("NFKC", s or "").strip()


def num_or_none(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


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
    for cls, ext, rn, _rc in FORM_RULES:
        if m := re.search(rn, base) or re.search(rn, n):
            return cls, ext, f"name:{m.group(0)}"
    for cls, ext, _rn, rc in FORM_RULES:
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
