"""인용 검증 채점(실험 A): 인용이 새 문서에 그대로 있는가, 변경된 줄에 있는가, 정답 새 값이 들어 있는가.

정규화는 checker.normalize.squash(전각·따옴표·공백·대소문자 무시)를 쓴다. 정답 값은 시나리오의 expected에서만 가져온다.
"""

from __future__ import annotations

import re
import unicodedata

from checker.normalize import squash

UNIT = re.compile(
    r"(\d+(?:\.\d+)?)\s*(mg\s*(?:/|per)\s*g|mg|μg|µg|kg|g(?![a-z])|%|ppm|days?|weeks?|months?|years?|日|週間|週|か月|ヶ月|ヵ月|年)",
    re.I,
)
SCALE = {
    "mg": ("mass", 1),
    "g": ("mass", 1000),
    "kg": ("mass", 1_000_000),
    "μg": ("mass", 0.001),
    "µg": ("mass", 0.001),
    "%": ("ratio", 1),
    "mg/g": ("ratio", 0.1),
    "ppm": ("ratio", 0.0001),
    "day": ("day", 1),
    "日": ("day", 1),
    "week": ("day", 7),
    "週間": ("day", 7),
    "週": ("day", 7),
    "month": ("day", 30),
    "か月": ("day", 30),
    "ヶ月": ("day", 30),
    "ヵ月": ("day", 30),
    "year": ("day", 365),
    "年": ("day", 365),
}


WORDS = {
    w: str(i)
    for i, w in enumerate(
        "one two three four five six seven eight nine ten eleven twelve".split(), 1
    )
}
WORD_BEFORE_PERIOD = re.compile(
    rf"\b({'|'.join(WORDS)})\b(?=[\s-]*(?:days?|weeks?|months?|years?)\b)"
)


def numerals(text: str) -> str:
    """전각·천 단위 쉼표를 맞추고 기간 앞 영어 수사(two months)를 숫자로."""
    text = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", unicodedata.normalize("NFKC", text)).lower()
    return WORD_BEFORE_PERIOD.sub(lambda m: WORDS[m.group(1)], text)


def unit_values(text: str) -> set[tuple[str, float]]:
    """글 속 '숫자+단위'를 (차원, 기준 단위 값)으로. 천 단위 쉼표·전각 숫자를 맞춘다."""
    text = numerals(text)
    out = set()
    for n, unit in UNIT.findall(text):
        key = (
            re.sub(r"\s+", "", unit).replace("per", "/").rstrip("s")
            if unit.lower().rstrip("s") != "ppm"
            else "ppm"
        )
        key = key if key in SCALE else key.rstrip("s")
        if key in SCALE:
            dim, k = SCALE[key]
            out.add((dim, round(float(n) * k, 6)))
    return out


def changed_lines(s: dict) -> list[str]:
    """새 문서 줄 중 이전 문서에 없는 줄."""
    old = {squash(l) for l in s["old_doc"].splitlines() if l.strip()}
    return [l.strip() for l in s["new_doc"].splitlines() if l.strip() and squash(l) not in old]


def expected_values(s: dict) -> set[tuple[str, float]]:
    """정답 정책 수정이 바꾼 숫자 값(기준 단위). 값이 없는 수정(금지 추가·삭제 등)은 빈 집합."""
    out = set()
    for path, rule in s["expected"]["files"].items():
        if rule is None:
            continue
        base = (s["base_policy"]["files"].get(path) or {}).get("parameters", {})
        p = rule.get("parameters", {})
        for key in ("maximum", "maxDays"):
            if key in p and (p[key] != base.get(key) or p.get("unit") != base.get("unit")):
                unit = (
                    "day"
                    if key == "maxDays"
                    else (
                        p.get("unit")
                        or ("%" if rule.get("ruleType") == "concentration_limit" else "")
                    )
                )
                if unit in SCALE:
                    dim, k = SCALE[unit]
                    out.add((dim, round(float(p[key]) * k, 6)))
    return out


def score_quote(quote: str | None, s: dict) -> dict:
    """a: 새 문서에 그대로 있음, b: 변경된 줄과 겹침, c: 정답 새 값이 인용에 있음(정답 값이 없으면 None)."""
    q = squash(quote or "")
    a = bool(q) and q in squash(s["new_doc"])
    b = bool(q) and any((squash(l) in q or q in squash(l)) for l in changed_lines(s) if squash(l))
    exp = expected_values(s)
    c = None if not exp else bool(exp & unit_values(quote or ""))
    return {"a": a, "b": b, "c": c}


def rates(rows: list[dict]) -> dict:
    """항목별 점수 목록 -> 위조율(a 실패), 변경 줄 밖 인용률(b 실패), 값 불일치율(c 실패), 어느 하나라도 실패한 비율."""
    cs = [r["c"] for r in rows if r["c"] is not None]
    return {
        "n": len(rows),
        "forged": sum(not r["a"] for r in rows) / len(rows) if rows else None,
        "outside": sum(not r["b"] for r in rows) / len(rows) if rows else None,
        "mismatch": (sum(not c for c in cs) / len(cs)) if cs else None,
        "n_value": len(cs),
        "any_fail": sum(not (r["a"] and r["b"] and r["c"] is not False) for r in rows) / len(rows)
        if rows
        else None,
    }
