"""점검기의 조건 유형이 판정 엔진의 capability 목록과 맞는지 본다(#268).

capability 목록(contracts/capabilities/rule-types.json)은 BE 규칙 handler 목록에서 생성한다.
판정 엔진에 ruleType이 더해지거나 빠지면 이 시험이 실패해, 점검기가 그 유형을 다루는 곳
(정책 원본 어댑터, 표 대조, 분류 프롬프트)을 함께 고치게 한다.
"""

import json

import pytest

from checker import compare, policy_source
from checker.capabilities import (
    CAPABILITIES,
    CAPABILITIES_REF,
    LEGACY_CONDITIONS,
    NOT_IN_ENGINE,
    RULE_TYPES,
    VALUE_TYPES,
    Capabilities,
    load_capabilities,
)
from checker.rules import CONDITION_TYPES, SOURCE_ONLY_CONDITIONS
from checker.triage import CONDITION_HINTS, RESPONSE_SCHEMA, SYSTEM_PROMPT, normalise_finding

# 점검기가 다루는 판정 엔진의 ruleType. 엔진의 handler 목록이 바뀌면 여기와 점검기를 함께 고친다.
ENGINE_RULE_TYPES = {
    "prohibited",
    "approval_required",
    "no_restriction_found",
    "requires_review",
    "quantity_limit",
    "concentration_limit",
    "days_supply_limit",
}


def test_condition_types_are_the_engine_rule_types():
    assert set(RULE_TYPES) == ENGINE_RULE_TYPES
    assert CONDITION_TYPES == RULE_TYPES
    assert set(VALUE_TYPES) == {"quantity_limit", "concentration_limit", "days_supply_limit"}


def test_every_engine_rule_type_is_handled_by_the_checker():
    # 정책 원본 어댑터: 기준 값이 없는 유형은 판정이 정해져 있고, 있는 유형은 onExceed를 쓴다
    assert set(policy_source.CONDITION_OF) == ENGINE_RULE_TYPES
    assert set(policy_source.VERDICT_OF) | set(VALUE_TYPES) == ENGINE_RULE_TYPES
    # 표 대조·새 규칙 제안: 판단 보류·제한 미발견은 표 행으로 만들지 않는다
    assert set(compare.VERDICT_OF) | set(SOURCE_ONLY_CONDITIONS) == ENGINE_RULE_TYPES
    assert set(compare.RULE_SUFFIX) == set(compare.VERDICT_OF)
    # 분류 프롬프트의 예시
    assert set(CONDITION_HINTS) == ENGINE_RULE_TYPES


def test_prompt_lists_each_rule_type_with_the_engine_description():
    enum = RESPONSE_SCHEMA["properties"]["items"]["items"]["properties"]["condition_type"]["enum"]
    assert enum == [*RULE_TYPES, NOT_IN_ENGINE, "NONE"]
    prompt = SYSTEM_PROMPT.format(country="Japan")
    for capability in CAPABILITIES:
        assert f"- {capability.rule_type}: {capability.description}" in prompt
    assert f"- {NOT_IN_ENGINE}: " in prompt
    # 예전 이름은 프롬프트에 남지 않는다
    for legacy in LEGACY_CONDITIONS:
        assert legacy not in prompt


@pytest.mark.parametrize(
    ("answered", "expected"),
    [
        ("approval_required", "approval_required"),
        ("PERMIT_REQUIRED", "approval_required"),  # 저장해 둔 예전 답
        ("TOTAL_AMOUNT_MAX", "quantity_limit"),
        ("DOCUMENT_REQUIRED", NOT_IN_ENGINE),
        ("PRODUCT_FORM_LIMIT", NOT_IN_ENGINE),
        ("OTHER", NOT_IN_ENGINE),
        ("MEDICAL_CERTIFICATE_MAX_AGE", NOT_IN_ENGINE),  # 스키마를 어긴 이름
        ("NONE", "NONE"),
        ("", ""),
    ],
)
def test_model_conditions_are_read_as_engine_rule_types(answered, expected):
    assert normalise_finding({"condition_type": answered})["condition_type"] == expected


def test_legacy_names_map_into_the_engine_or_not_in_engine():
    assert set(LEGACY_CONDITIONS.values()) <= ENGINE_RULE_TYPES | {NOT_IN_ENGINE}


def test_a_broken_capability_file_fails_with_the_reason(tmp_path):
    path = tmp_path / "rule-types.json"
    path.write_text(json.dumps({"ruleTypes": [{"ruleType": "prohibited"}]}), encoding="utf-8")
    with pytest.raises(ValueError, match="contracts:generate"):
        load_capabilities(path)
    with pytest.raises(ValueError, match="contracts:generate"):
        load_capabilities(tmp_path / "missing.json")


# Capabilities 모듈(기준 커밋의 파일 묶음으로 하는 규칙 지원 검사) --------------------------
# 시험용 capability 목록(가상 규칙 유형). 실제 판정 엔진의 목록이 아니다.
FIXTURE_LIST = json.dumps(
    {
        "ruleTypes": [
            {
                "ruleType": "fixture_limit",
                "description": "시험용 상한",
                "acceptedTargets": ["INGREDIENTS"],
                "parameters": {
                    "type": "object",
                    "properties": {"maximum": {"type": "number"}},
                    "required": ["maximum"],
                    "additionalProperties": False,
                },
                "possibleInputs": ["medication.quantity"],
            },
            {
                "ruleType": "prohibited",
                "description": "시험용 금지",
                "acceptedTargets": ["INGREDIENTS", "ALL"],
                "parameters": {"type": "object", "additionalProperties": False},
                "possibleInputs": [],
            },
        ]
    }
).encode()


@pytest.fixture
def listed() -> Capabilities:
    return Capabilities.from_files({CAPABILITIES_REF: FIXTURE_LIST})


def test_the_base_commit_list_is_used_when_present(listed):
    assert listed.rule_types == ("fixture_limit", "prohibited")
    assert listed.value_types == ("fixture_limit",)


def test_a_base_commit_without_a_list_uses_the_working_tree_list():
    """목록 없을 때 정책: #268 전 커밋은 작업 트리의 목록을 쓴다."""
    assert Capabilities.from_files({}).rule_types == RULE_TYPES


def test_a_broken_list_in_the_base_commit_fails_with_the_reason():
    with pytest.raises(ValueError, match="contracts:generate"):
        Capabilities.from_files({CAPABILITIES_REF: b'{"ruleTypes": [{}]}'})
    with pytest.raises(ValueError, match="규칙 유형이 없다"):
        Capabilities.from_files({CAPABILITIES_REF: b'{"ruleTypes": []}'})


def test_supported_rule_has_no_reasons(listed):
    assert (
        listed.support("fixture_limit", "INGREDIENTS", {"maximum": 3}, ["medication.quantity"])
        == []
    )
    # 적용 대상·파라미터를 주지 않으면 그 부분은 보지 않는다
    assert listed.support("fixture_limit") == []


def test_unsupported_rule_lists_every_reason(listed):
    assert listed.support("fixture_limit", "ALL", {"maximum": "x"}, ["trip.entryDate"]) == [
        "target.type ALL은 fixture_limit의 적용 대상 유형이 아니다",
        "parameters/maximum가 fixture_limit 형식과 맞지 않는다('x' is not of type 'number')",
        "fixture_limit이 요구할 수 없는 입력이다: trip.entryDate"
        " (새 입력은 판정 엔진이 이해한다고 가정하지 않는다)",
    ]
    assert listed.support("document_required") == [
        "판정 엔진에 없는 규칙 유형이다: document_required"
    ]


def test_legacy_condition_names_are_read_only_when_asked(listed):
    assert listed.support("PROHIBITED") == ["판정 엔진에 없는 규칙 유형이다: PROHIBITED"]
    assert listed.support("PROHIBITED", "ALL", legacy=True) == []
    assert listed.get("PROHIBITED", legacy=True).rule_type == "prohibited"
