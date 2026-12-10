"""점검 결과의 Delta를 3.0.0으로 옮기기(#500). 값은 시험용이다."""

import pytest

from core.contracts import contract_validator, format_errors
from core.delta_v3 import to_v3

EVIDENCE = {
    "sourceId": "test-source",
    "snapshotSha256": "a" * 64,
    "locator": "line:1",
    "excerpt": "시험용 가상 원문",
}
POLICY = {"stateHash": "c" * 64, "groups": [{"name": "g", "ingredients": ["a", "b"]}]}


def v2(**fields) -> dict:
    return {
        "id": "D",
        "jurisdiction": "JP",
        "regulatoryArea": "PHARMACEUTICAL",
        "evidence": [EVIDENCE],
        "unresolvedQuestions": [],
        "hypothetical": False,
        "targetRuleId": "jp-x",
        **fields,
    }


def change(path, before, after) -> dict:
    return {"path": path, "before": before, "after": after}


def converted(delta: dict) -> dict:
    result = to_v3(delta, POLICY)
    assert format_errors(contract_validator("regulation:delta-v3"), result) == []
    assert result["baseStateHash"] == POLICY["stateHash"]
    return result


def test_an_update_keeps_its_values_and_moves_the_target_path():
    result = converted(
        v2(
            op="UPDATE",
            proposedChanges=[
                change("/parameters/maximum", 300, 150),
                change("/target/ingredients", ["a"], ["a", "b"]),
            ],
        )
    )
    assert (result["targetKind"], result["targetId"]) == ("REGULATION", "jp-x")
    assert [c["path"] for c in result["proposedChanges"]] == [
        "/parameters/maximum",
        "/targetIngredientIds",
    ]


def test_group_members_are_compared_in_the_current_policy_order():
    result = converted(
        v2(
            op="UPDATE",
            targetKind="INGREDIENT_GROUP",
            targetGroupId="g",
            proposedChanges=[change("/ingredients", ["b", "a"], ["b", "a", "c"])],
        )
    )
    assert result["proposedChanges"] == [change("/ingredients", ["a", "b"], ["a", "b", "c"])]


def test_a_new_regulation_gets_the_current_policy_shape():
    candidate = {
        "direction": "IMPORT",
        "effectiveFrom": "2026-01-01",
        "target": {"type": "INGREDIENTS", "ingredients": ["a"]},
        "ruleType": "prohibited",
        "parameters": {},
        "evidence": [{"sourceId": "test-source", "locator": "line:1"}],
    }
    result = converted(v2(op="ADD", proposedChanges=[change("", None, candidate)]))
    after = result["proposedChanges"][0]["after"]
    assert after["targetIngredientIds"] == ["a"] and "effectiveFrom" not in after
    assert after["evidence"][0]["quote"] == EVIDENCE["excerpt"]


@pytest.mark.parametrize(
    "delta",
    [
        v2(op="REMOVE", proposedChanges=[change("", {}, None)]),
        v2(op="UPDATE", proposedChanges=[change("/effectiveTo", None, "2027-01-01")]),
        v2(op="UPDATE", proposedChanges=[change("/evidence", [], [])]),
    ],
)
def test_what_the_new_contract_cannot_say_is_left_to_people(delta):
    with pytest.raises(ValueError):
        to_v3(delta, POLICY)
