import json

from evaluation_v2.scoring.score import outcome_kind, policy_accuracy, score_system, semantic

R = {
    "direction": "IMPORT",
    "effectiveTo": None,
    "target": {"type": "INGREDIENTS", "ingredients": ["zolpidem"]},
    "ruleType": "quantity_limit",
    "parameters": {"maximum": 300, "unit": "mg", "onExceed": "APPROVAL_REQUIRED"},
    "evidence": [],
}


def edit(**p):
    r = json.loads(json.dumps(R))
    r["parameters"].update(p)
    return r


def scn(action="auto_update", files=None, ctype="속성 변경"):
    return {
        "id": "s",
        "change_type": ctype,
        "expected": {"action": action, "files": files or {}},
        "decision_tests": [
            {"fixture": {"id": "a"}, "expect": "APPROVAL_REQUIRED", "regression": False},
            {"fixture": {"id": "r"}, "expect": "NO_RESTRICTION_FOUND", "regression": True},
        ],
    }


def res(files, status="updated"):
    return {
        "status": status,
        "files": {p: json.dumps(c) if c is not None else None for p, c in files.items()},
        "llm_calls": 1,
        "tokens": {"prompt": 1, "completion": 1},
        "seconds": 1.0,
    }


def test_unit_conversion_is_semantically_equal():
    assert semantic(edit(maximum=0.3, unit="g")) == semantic(edit(maximum=300))


def test_policy_accuracy_detects_wrong_value_and_wrong_target():
    s = scn(files={"p": edit(maximum=150)})
    assert policy_accuracy(s, res({"p": edit(maximum=0.15, unit="g")}))["success"]
    assert not policy_accuracy(s, res({"p": edit(maximum=100)}))["success"]
    assert not policy_accuracy(s, res({"q": edit(maximum=150)}))["success"]
    assert policy_accuracy(scn("no_change"), res({})) is None


def test_outcome_kind():
    assert outcome_kind(res({}, "escalated")) == "escalate" and outcome_kind(res({})) == "no_change"
    assert (
        outcome_kind(res({"p": R})) == "auto_update" and outcome_kind(res({}, "failed")) == "failed"
    )


def test_dangerous_allow_and_regression_rates():
    s = scn(files={"p": R})
    judged = {"s": {"verdicts": {"a": "NO_RESTRICTION_FOUND", "r": "PROHIBITED"}}}
    out = score_system(
        [s],
        {"s": res({"p": R})},
        judged,
        {"s": {"a": "APPROVAL_REQUIRED", "r": "NO_RESTRICTION_FOUND"}},
    )
    assert (
        out["dangerous_allow"] == 1.0
        and out["regression_error"] == 1.0
        and out["e2e_overall"] == 0.0
    )


def test_unneeded_and_missed_escalation():
    s = scn("escalate_to_human")
    ok = score_system(
        [s],
        {"s": res({}, "escalated")},
        {"s": {"verdicts": {"a": "x", "r": "x"}}},
        {"s": {"a": "x", "r": "x"}},
    )
    assert ok["escalation_recall"] == 1.0
    missed = score_system(
        [s], {"s": res({"p": R})}, {"s": {"verdicts": {}}}, {"s": {"a": "x", "r": "x"}}
    )
    assert missed["escalation_recall"] == 0.0
