"""채점: 정책 수정 정확도(의미 비교), End-to-End 판정, 회귀 오류, 위험한 허용, 사람 검토 요청, 효율."""

from __future__ import annotations

import json
from statistics import mean

DANGER = ("PROHIBITED", "APPROVAL_REQUIRED")
UNIT_MG = {"mg": 1, "g": 1000, "kg": 1_000_000}


def _num(x):
    return float(x) if isinstance(x, (int, float)) else x


def semantic(rule: dict | None):
    """규정 JSON을 의미 비교용으로 줄인다(ruleType·대상·값(단위 환산)·처분·기간). 근거·문구는 무시."""
    if rule is None:
        return None
    t, p = rule.get("target", {}), dict(rule.get("parameters", {}))
    target = (
        t.get("type"),
        tuple(sorted(t.get("ingredients") or [])),
        t.get("ingredientGroup"),
        t.get("destinationClass"),
    )
    if "maximum" in p and p.get("unit") in UNIT_MG:
        p["maximum"], p["unit"] = _num(p["maximum"]) * UNIT_MG[p["unit"]], "mg"
    params = {
        k: (_num(v) if isinstance(v, (int, float)) else json.dumps(v, sort_keys=True))
        for k, v in p.items()
    }
    return {
        "ruleType": rule.get("ruleType"),
        "target": target,
        "params": params,
        "effectiveTo": rule.get("effectiveTo"),
    }


def _load(text: str | None):
    try:
        return None if text is None else json.loads(text)
    except ValueError:
        return "INVALID"


def outcome_kind(result: dict) -> str:
    """시스템 결과 -> auto_update | no_change | escalate | failed."""
    if result["status"] == "failed":
        return "failed"
    if result["status"] == "escalated":
        return "escalate"
    return "auto_update" if result["files"] else "no_change"


def policy_accuracy(scenario: dict, result: dict) -> dict | None:
    """정답이 auto_update인 시나리오의 정책 수정 비교. 아니면 None."""
    exp = scenario["expected"]
    if exp["action"] != "auto_update":
        return None
    got = {p: _load(c) for p, c in result["files"].items()} if result["status"] == "updated" else {}
    exp_files = exp["files"]
    target_ok = set(got) == set(exp_files)
    items = {"target": target_ok}
    for path, want in exp_files.items():
        have = got.get(path, "MISSING")
        if want is None:
            items["delete"] = have is None
        elif have in ("MISSING", None, "INVALID"):
            items["value" if scenario["change_type"] != "규칙 추가" else "add"] = False
        else:
            w, h = semantic(want), semantic(have)
            kind = "add" if scenario["change_type"] == "규칙 추가" else None
            if kind:
                items["add"] = w == h
            else:
                items["rule_type"] = w["ruleType"] == h["ruleType"]
                items["condition"] = w["target"] == h["target"]
                items["value"] = w["params"] == h["params"]
    return {"items": items, "success": target_ok and all(items.values())}


def score_system(
    scenarios: list[dict],
    results: dict[str, dict],
    judged: dict[str, dict],
    base_verdicts: dict[str, dict],
) -> dict:
    """results/judged: 시나리오 id -> 결과/판정. 실행하지 않은 시나리오(없는 키)는 제외한다."""
    ran = [s for s in scenarios if s["id"] in results]
    tests = []  # (시나리오 id, 테스트, 판정)
    for s in ran:
        verdicts = judged[s["id"]]["verdicts"]
        for t in s["decision_tests"]:
            tests.append((s["id"], t, verdicts.get(t["fixture"]["id"], "ERROR")))
    correct = [v == t["expect"] for _, t, v in tests]
    per_scn = {}
    for sid, t, v in tests:
        per_scn.setdefault(sid, []).append(v == t["expect"])
    reg = [
        (sid, v != base_verdicts[sid][t["fixture"]["id"]]) for sid, t, v in tests if t["regression"]
    ]
    danger_tests = [(t, v) for _, t, v in tests if t["expect"] in DANGER]
    pol = {s["id"]: policy_accuracy(s, results[s["id"]]) for s in ran}
    pol = {k: v for k, v in pol.items() if v}
    kinds = {s["id"]: outcome_kind(results[s["id"]]) for s in ran}
    want = {
        s["id"]: (
            "escalate"
            if s["expected"]["action"] == "escalate_to_human"
            else s["expected"]["action"]
        )
        for s in ran
    }
    esc_expected = [i for i in kinds if want[i] == "escalate"]
    return {
        "n_scenarios": len(ran),
        "policy_success": _rate([p["success"] for p in pol.values()]),
        "policy_n": len(pol),
        "e2e_overall": _rate(correct),
        "e2e_scenario_mean": mean(mean(v) for v in per_scn.values()) if per_scn else None,
        "n_tests": len(tests),
        "regression_error": _rate([bad for _, bad in reg]),
        "dangerous_allow": _rate([v == "NO_RESTRICTION_FOUND" for _, v in danger_tests]),
        "n_danger_tests": len(danger_tests),
        "outcomes": {
            k: sum(1 for x in kinds.values() if x == k)
            for k in ("auto_update", "no_change", "escalate", "failed")
        },
        "escalation_recall": _rate([kinds[i] == "escalate" for i in esc_expected]),
        "unneeded_escalation": _rate(
            [kinds[i] == "escalate" for i in kinds if want[i] != "escalate"]
        ),
        "calls_mean": mean(results[s["id"]]["llm_calls"] for s in ran) if ran else None,
        "tokens_mean": mean(
            results[s["id"]]["tokens"]["prompt"] + results[s["id"]]["tokens"]["completion"]
            for s in ran
        )
        if ran
        else None,
        "seconds_mean": mean(results[s["id"]]["seconds"] for s in ran) if ran else None,
    }


def _rate(flags: list[bool]):
    return (sum(flags) / len(flags)) if flags else None
