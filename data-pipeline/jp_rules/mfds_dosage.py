"""식약처(MFDS) 용법용량(UD) XML 파싱 및 성인 일일 최대 복용량 추출."""

from __future__ import annotations

import html
import re
from collections import Counter

from mfds_parsers import nfkc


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
COUNT_UNITS = {"정", "캡슐", "포", "환", "매", "병", "방울", "스푼", "회분", "mL"}
MASS_MG = {"mg": 1.0, "g": 1000.0, "ug": 0.001}
SOLID = {"tablet", "capsule", "powder_granule", "pill", "troche", "sublingual", "buccal", "gum"}
_DOSE_EXPR = RANGE + r"\s*" + UNIT_RX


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


def _collect_sentence_candidates(sentences, times_any, add):
    for sn in sentences:
        for m in re.finditer(
            r"1일\s*(?:최대|총)\s*(?:투여량|투여용량|용량|복용량|사용량)?\s*(?:은|는|이|가)?\s*(?:최대\s*)?"
            + _DOSE_EXPR
            + r"(?!\s*/?\s*\d*\s*회)",
            sn,
        ):
            add(hi(m), m.group(3), "daily_max_stated", m.group(0))
        for m in re.finditer(
            r"24시간\s*(?:동안|이내|내)?\s*(?:에)?\s*(?:최대\s*)?(?:총\s*)?"
            + _DOSE_EXPR
            + r"(?=[^.]{0,12}?(?:초과|넘|까지))",
            sn,
        ):
            add(hi(m), m.group(3), "daily_24h_limit", m.group(0))
        tm = re.search(r"1일\s*" + RANGE + r"\s*회", sn)
        for m in re.finditer(r"1회\s*(?:[^\s\d]{0,12}\s*)?" + _DOSE_EXPR, sn):
            if tm or times_any:
                add(
                    hi(m) * hi(tm or times_any),
                    m.group(3),
                    "per_dose_x_times" if tm else "per_dose_x_times_far",
                    m.group(0),
                )
        for m in re.finditer(
            r"1일\s*(?:투여량|용량|복용량)?\s*(?:은|는|으로)?\s*" + _DOSE_EXPR + r"(?!\s*/?\s*\d*\s*회)",
            sn,
        ):
            add(hi(m), m.group(3), "daily_direct", m.group(0))
        for m in re.finditer(
            _DOSE_EXPR + r"[^.\d]{0,25}?1일\s*" + RANGE + r"\s*회\s*(?:로\s*|에\s*)?(?:나누어|분할|분복)",
            sn,
        ):
            add(hi(m), m.group(3), "daily_divided", m.group(0)[: m.end(3) - m.start()])
        for m in re.finditer(
            _DOSE_EXPR
            + r"\s*(?:씩|을|를)?[^.\d]{0,15}?1일\s*"
            + RANGE
            + r"\s*회(?!\s*(?:로\s*|에\s*)?(?:나누어|분할|분복))",
            sn,
        ):
            if not re.search(r"1회\s*$", sn[: m.start()]):
                add(
                    hi(m) * hi(m, 4), m.group(3), "dose_x_times", m.group(0)[: m.end(3) - m.start()]
                )
        for m in re.finditer(
            r"1일\s*" + RANGE + r"\s*회[^.]{0,40}?" + _DOSE_EXPR + r"\s*(?:씩|을|를)", sn
        ):
            if "1회" not in m.group(0):
                add(
                    hi(m, 3) * hi(m),
                    m.group(5),
                    "times_x_dose",
                    m.group(0)[m.start(3) - m.start() :],
                )
        for m in re.finditer(_DOSE_EXPR + r"[^.]{0,20}?(?:주|1주일에)\s*1회", sn):
            add(hi(m), m.group(3), "weekly_single_dose", m.group(0))
        for m in re.finditer(r"(?:1?주|1주일에)\s*1회\s*(?:1회\s*)?" + _DOSE_EXPR, sn):
            add(hi(m), m.group(3), "weekly_single_dose", m.group(0))
        hm = re.search(r"(\d+)\s*시간\s*(?:마다|간격)", sn)
        if hm and not tm and 0 < int(hm.group(1)) <= 24:
            for m in re.finditer(r"1회\s*(?:[^\s\d]{0,12}\s*)?" + _DOSE_EXPR, sn):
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


def _collect_strength_pair_candidates(sentences, n_ingredients, product_name, cands):
    sp = re.search(
        r"(\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?)+)\s*(?:밀리그램|밀리그람|mg)", nfkc(product_name)
    )
    if not (n_ingredients > 1 and sp):
        return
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
            ratios = [a / b for a, b in zip(pair, own, strict=True)]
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


def max_daily(
    text, n_ingredients=1, product_name="", form_class="", strength_mg=None, unit_kind=""
):
    """Adult maximum daily dose. Every regimen in the adult text yields a candidate daily amount; the answer is the
    largest candidate in the preferred unit (count units first: 정/캡슐/포/mL, which days-of-supply counts in).
    Returns (amount, unit, method, per_units) or (None, None, reason, None)."""
    t = clean_ud(text)
    lines = [line.strip() for line in t.split("\n") if line.strip()]
    adult = [
        line
        for line in lines
        if not re.search(CHILD, line) or re.search(r"(성인|15세\s*이상|12세\s*이상)", line)
    ]
    src = adult if adult else lines
    sentences = [
        x for line in src for x in re.split(r"(?<=[다요])\.\s*|\s/\s|;", line) if x.strip()
    ]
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

    _collect_sentence_candidates(sentences, times_any, add)
    if times_any and re.search(r"(다음|아래)[^\n]{0,6}1회\s*(?:용량|량|권장용량)", t):
        for line in lines:
            if re.search(r"(성인|15세\s*이상|만\s*1[2-5]세\s*이상)", line) and not re.search(
                r"미만\s*$", line
            ):
                m = re.search(_DOSE_EXPR, re.sub(r"\d+세", "", line))
                if m:
                    add(hi(m) * hi(times_any), m.group(3), "age_table_x_times", m.group(0))
    _collect_strength_pair_candidates(sentences, n_ingredients, product_name, cands)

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
