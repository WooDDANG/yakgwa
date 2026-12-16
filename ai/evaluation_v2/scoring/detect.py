"""감지 평가 채점: 감지 재현율, 위험한 누락, 오경보율, 경로 정확도, 추출 정확도(순수 함수)."""

from __future__ import annotations

import random

LABEL = {"auto_update": "DATA", "escalate_to_human": "HUMAN", "no_change": "NOISE"}
MASS = {"mg": 1, "g": 1000, "kg": 1_000_000}


def label(s: dict) -> str:
    return LABEL[s["expected"]["action"]]


def canon(value, unit=None):
    """숫자는 mg 환산, 나머지는 소문자 문자열."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None if value is None else str(value).strip().lower()
    return round(v * MASS.get((unit or "").lower(), 1), 6)


def expected_rules(s: dict) -> list[dict] | None:
    """기대 정책 수정에서 (성분 집합, 규칙 유형, 핵심 값 후보)를 뽑는다. 삭제가 있으면 None(추출 평가 제외)."""
    out = []
    for path, rule in s["expected"]["files"].items():
        if rule is None:
            return None
        base = s["base_policy"]["files"].get(path)
        p, bp = rule.get("parameters", {}), (base or {}).get("parameters", {})
        t = rule["target"]
        keys = [
            k
            for k in ("maximum", "maxDays", "onExceed")
            if k in p and (base is None or p[k] != bp.get(k) or p.get("unit") != bp.get("unit"))
        ]
        value = (
            None if not keys else canon(p[keys[0]], p.get("unit") if keys[0] == "maximum" else None)
        )
        out.append(
            {
                "ing": frozenset(
                    i.lower() for i in (t.get("ingredients") or [t.get("ingredientGroup") or ""])
                ),
                "type": rule["ruleType"],
                "value": value,
            }
        )
    return out


def extracted(s: dict, result: dict, system: str) -> list[dict]:
    """시스템이 낸 changes를 같은 형태로 줄인다."""
    out = []
    base_rules = [
        r for r in s["base_policy"]["files"].values() if isinstance(r, dict) and "target" in r
    ]
    if system == "pure_llm":
        for c in result["changes"]:
            out.append(
                {
                    "ing": frozenset(
                        x.strip().lower()
                        for x in str(c.get("ingredient", ""))
                        .replace(" and ", ",")
                        .replace("/", ",")
                        .split(",")
                        if x.strip()
                    ),
                    "type": str(c.get("rule_type", "")).lower(),
                    "values": {canon(c.get("new_value"), c.get("unit"))},
                }
            )
    elif system == "yakgwa":
        upd: dict[str, dict] = {}
        for c in result["changes"]:
            if c["op"] == "ADD":
                r = c["rule"]
                out.append(
                    {
                        "ing": frozenset([str(r.get("ingredient_inn", "")).lower()]),
                        "type": str(r.get("condition_type", "")).lower(),
                        "values": {
                            canon(r.get("value"), r.get("unit")),
                            canon(r.get("verdict_if_triggered")),
                        },
                    }
                )
            elif c["op"] == "UPDATE":
                ing = c["rule_id"].split(":")[0].lower()
                u = upd.setdefault(ing, {"vals": {}, "unit": None})
                if c["field"] == "unit":
                    u["unit"] = c["new"]
                else:
                    u["vals"][c["field"]] = c["new"]
        for ing, u in upd.items():
            unit = u["unit"] or next(
                (
                    r["parameters"].get("unit")
                    for r in base_rules
                    if ing in (r["target"].get("ingredients") or [])
                ),
                None,
            )
            typ = next(
                (
                    r["ruleType"]
                    for r in base_rules
                    if ing in (r["target"].get("ingredients") or [])
                ),
                "",
            )
            out.append(
                {
                    "ing": frozenset([ing]),
                    "type": typ.lower(),
                    "values": {
                        canon(v, unit if k == "value" else None) for k, v in u["vals"].items()
                    },
                }
            )
    return out


def extraction_ok(s: dict, result: dict, system: str) -> bool | None:
    exp = expected_rules(s)
    if exp is None or not exp:
        return None
    got = extracted(s, result, system)
    return all(
        any(
            g["ing"] == e["ing"]
            and g["type"] == e["type"]
            and (e["value"] is None or e["value"] in g["values"])
            for g in got
        )
        for e in exp
    )


def score(scenarios: list[dict], results: dict[str, dict], system: str) -> dict:
    ran = [s for s in scenarios if s["id"] in results]
    ok = [s for s in ran if results[s["id"]]["status"] == "ok"]
    failed = [s["id"] for s in ran if results[s["id"]]["status"] != "ok"]
    route = {s["id"]: results[s["id"]]["route"] for s in ok}
    changed = [s for s in ok if label(s) != "NOISE"]
    quiet = [s for s in ok if label(s) == "NOISE"]
    ext = {
        s["id"]: extraction_ok(s, results[s["id"]], system)
        for s in ok
        if label(s) == "DATA" and route[s["id"]] == "DATA"
    }
    ext = {k: v for k, v in ext.items() if v is not None}
    return {
        "n": len(ran),
        "failed": failed,
        "n_ok": len(ok),
        "recall": [route[s["id"]] != "NOISE" for s in changed],
        "misses": [s["id"] for s in changed if route[s["id"]] == "NOISE"],
        "false_alarm": [route[s["id"]] != "NOISE" for s in quiet],
        "false_alarm_ids": [s["id"] for s in quiet if route[s["id"]] != "NOISE"],
        "path": [route[s["id"]] == label(s) for s in ok],
        "confusion": {(label(s), route[s["id"]]): 0 for s in ok} | {},
        "arbitrary_data": [s["id"] for s in ok if label(s) == "HUMAN" and route[s["id"]] == "DATA"],
        "n_human_label": sum(label(s) == "HUMAN" for s in ok),
        "unneeded_human": [s["id"] for s in ok if label(s) == "DATA" and route[s["id"]] == "HUMAN"],
        "n_data_label": sum(label(s) == "DATA" for s in ok),
        "extraction": list(ext.values()),
        "extraction_ids": ext,
        "calls": [results[s["id"]]["llm_calls"] for s in ran],
        "tokens": [sum(results[s["id"]]["tokens"].values()) for s in ran],
        "seconds": [results[s["id"]]["seconds"] for s in ran],
    }


def confusion(scenarios, results):
    m: dict[tuple[str, str], int] = {}
    for s in scenarios:
        r = results.get(s["id"])
        if r and r["status"] == "ok":
            m[(label(s), r["route"])] = m.get((label(s), r["route"]), 0) + 1
    return m


def rate(flags):
    return sum(flags) / len(flags) if flags else None


def bootstrap(per_scn: list[list[bool]], n=2000, seed=7):
    """시나리오 단위 부트스트랩 95% 구간. per_scn: 시나리오마다 불리언 목록(보통 1개)."""
    per_scn = [p for p in per_scn if p]
    if len(per_scn) < 2:
        return None
    rng, vals = random.Random(seed), []
    for _ in range(n):
        pick = [rng.choice(per_scn) for _ in per_scn]
        flat = [x for p in pick for x in p]
        vals.append(sum(flat) / len(flat))
    vals.sort()
    return vals[int(0.025 * n)], vals[int(0.975 * n) - 1]
