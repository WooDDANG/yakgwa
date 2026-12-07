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
    LEGACY_CONDITIONS,
    NOT_IN_ENGINE,
    RULE_TYPES,
    VALUE_TYPES,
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
