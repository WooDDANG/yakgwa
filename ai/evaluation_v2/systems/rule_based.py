"""Rule-based: 이전·이후 문서에서 숫자+단위를 정규식으로 뽑아 같은 위치의 값이 바뀌면 같은 값을 가진 parameters만 교체한다.

위치가 맞지 않거나(숫자 개수가 다름) 교체할 자리를 하나로 정하지 못하면 사람 요청(escalated). 근거 인용 검사 없음.
shortcut: 값 교체만 한다(규칙 추가·삭제·대상·처분 변경은 못 한다), 더 하려면 별도 설계가 필요.
"""

from __future__ import annotations

import json
import re

from evaluation_v2.harness.policy import build_files

NUM = re.compile(r"(\d+(?:\.\d+)?)\s*(mg|kg|g|%|months?|weeks?|days?)(?![A-Za-z])", re.I)
SCALE = {
    "mg": ("mass", 1),
    "g": ("mass", 1000),
    "kg": ("mass", 1_000_000),
    "%": ("pct", 1),
    "day": ("days", 1),
    "days": ("days", 1),
    "week": ("days", 7),
    "weeks": ("days", 7),
    "month": ("days", 30),
    "months": ("days", 30),
}


def tokens(text: str) -> list[tuple[str, float]]:
    out = []
    for value, unit in NUM.findall(text):
        dim, k = SCALE[unit.lower()]
        out.append((dim, round(float(value) * k, 6)))
    return out


def _num(x: float):
    return int(x) if float(x).is_integer() else x


def run(scenario: dict, client=None) -> dict:
    zero = {"llm_calls": 0, "tokens": {"prompt": 0, "completion": 0}, "seconds": 0.0}
    old, new = tokens(scenario["old_doc"]), tokens(scenario["new_doc"])
    if len(old) != len(new):
        return {
            "status": "escalated",
            "files": {},
            **zero,
            "raw": {"reason": f"숫자 위치가 맞지 않음({len(old)} vs {len(new)})"},
        }
    diffs = [(o, n) for o, n in zip(old, new) if o != n]
    if any(o[0] != n[0] for o, n in diffs):
        return {
            "status": "escalated",
            "files": {},
            **zero,
            "raw": {"reason": "숫자의 종류(단위 차원)가 바뀜"},
        }
    rules = {
        p: json.loads(b)
        for p, b in build_files(scenario["base_policy"]["files"]).items()
        if p.startswith("regulations/")
    }
    changes: dict[str, str] = {}
    for (dim, o), (_, n) in diffs:
        hits = []
        for path, r in rules.items():
            p = r["parameters"]
            if (
                dim == "mass"
                and r["ruleType"] == "quantity_limit"
                and p.get("unit") == "mg"
                and p.get("maximum") == _num(o)
            ):
                hits.append((path, "maximum", _num(n)))
            elif (
                dim == "pct"
                and r["ruleType"] == "concentration_limit"
                and p.get("maximum") == _num(o)
            ):
                hits.append((path, "maximum", _num(n)))
            elif (
                dim == "days"
                and r["ruleType"] == "days_supply_limit"
                and p.get("maxDays") == _num(o)
            ):
                hits.append((path, "maxDays", _num(n)))
        if len(hits) != 1:
            return {
                "status": "escalated",
                "files": {},
                **zero,
                "raw": {"reason": f"{o}->{n}를 넣을 자리가 {len(hits)}곳"},
            }
        path, key, value = hits[0]
        rules[path]["parameters"][key] = value
        changes[path] = json.dumps(rules[path], ensure_ascii=False, indent=1)
    return {"status": "updated", "files": changes, **zero, "raw": {"diffs": diffs}}
