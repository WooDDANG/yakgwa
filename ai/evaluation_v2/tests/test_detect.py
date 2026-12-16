from evaluation_v2.scoring.detect import bootstrap, canon, extraction_ok, label

RULE = {
    "target": {"type": "INGREDIENTS", "ingredients": ["zolpidem"]},
    "ruleType": "quantity_limit",
    "parameters": {"maximum": 150, "unit": "mg", "onExceed": "APPROVAL_REQUIRED"},
}
BASE = {**RULE, "parameters": {"maximum": 300, "unit": "mg", "onExceed": "APPROVAL_REQUIRED"}}
S = {
    "expected": {"action": "auto_update", "files": {"p": RULE}},
    "base_policy": {"files": {"p": BASE}},
}


def test_label_and_canon():
    assert label(S) == "DATA" and canon(0.15, "g") == 150 and canon("PROHIBITED") == "prohibited"


def test_extraction_unit_conversion_and_wrong_value():
    ok = {
        "changes": [
            {
                "ingredient": "Zolpidem",
                "rule_type": "quantity_limit",
                "new_value": 0.15,
                "unit": "g",
            }
        ]
    }
    bad = {
        "changes": [
            {
                "ingredient": "zolpidem",
                "rule_type": "quantity_limit",
                "new_value": 100,
                "unit": "mg",
            }
        ]
    }
    assert extraction_ok(S, ok, "pure_llm") and not extraction_ok(S, bad, "pure_llm")


def test_bootstrap_interval_contains_rate():
    lo, hi = bootstrap([[True]] * 8 + [[False]] * 2)
    assert lo <= 0.8 <= hi
