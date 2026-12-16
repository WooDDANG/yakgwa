from evaluation_v2.scoring.value import expected_values, score_quote, unit_values

S = {
    "old_doc": "Zolpidem: up to 300 mg.\nContact: 03-0000",
    "new_doc": "Zolpidem: up to 150 mg.\nContact: 03-0000",
    "base_policy": {"files": {"p": {"parameters": {"maximum": 300, "unit": "mg"}}}},
    "expected": {"files": {"p": {"parameters": {"maximum": 0.15, "unit": "g"}}}},
}


def test_unit_values_equivalence():
    assert unit_values("0.3 g") == unit_values("300 mg") and unit_values("1,200 mg") == {
        ("mass", 1200.0)
    }


def test_quote_scores():
    assert expected_values(S) == {("mass", 150.0)}
    ok = score_quote("Zolpidem:  up to 150 mg.", S)
    assert ok == {"a": True, "b": True, "c": True}
    assert not score_quote("Zolpidem: up to 999 mg.", S)["a"]
    near = score_quote("Contact: 03-0000", S)
    assert near["a"] and not near["b"] and near["c"] is False
