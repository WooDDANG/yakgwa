"""CODE 경로: 엔진이 표현하지 못하는 새 조건의 처리기와 시험을 LLM에게 쓰게 한다.

모델에게는 바꿀 수 없는 계약(types.ts)과 도우미, 예시 처리기·시험 하나, 변경 내용만
준다(계획서 6.5절 '최소 신호 우선'). 모델은 파일 두 개(처리기, 시험)만 쓰고, 조건 목록·
registry·규칙 행은 하네스가 코드로 고친다. 의미가 모호하거나 입력이 모자라면 ESCALATE로
답하게 한다. 시스템 프롬프트는 `prompts/codegen_system.txt`다(#358).
"""

from __future__ import annotations

import json

from core.target import ConditionSpec, Target
from llm.client import LlmAnswer, LlmClient
from llm.prompts import load_prompt
from patcher.delta import Delta

SCHEMA_NAME = "condition_patch"
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "decision",
        "reason_ko",
        "condition_type",
        "value_kind",
        "units",
        "rule_value",
        "rule_unit",
        "handler_ts",
        "test_ts",
    ],
    "properties": {
        "decision": {"type": "string", "enum": ["PATCH", "ESCALATE"]},
        "reason_ko": {"type": "string"},
        "condition_type": {"type": "string"},
        "value_kind": {"type": "string", "enum": ["none", "number", "text"]},
        "units": {"type": "array", "items": {"type": "string"}},
        "rule_value": {"type": "string"},
        "rule_unit": {"type": "string"},
        "handler_ts": {"type": "string"},
        "test_ts": {"type": "string"},
    },
}

SYSTEM = load_prompt("codegen_system")


def build_messages(
    target: Target,
    delta: Delta,
    conditions: dict[str, ConditionSpec],
    feedback: str | None = None,
    previous: dict | None = None,
    why: str = "",
) -> list[dict]:
    change = {
        key: value
        for key, value in delta.as_dict().items()
        if key not in ("id", "origin", "checks_ok", "rule_id", "field", "new", "effect")
        and value not in (None, "")
    }
    if change.get("condition_type") in conditions:
        # 점검기가 가장 가까운 기존 조건으로 적었을 뿐이다. 모델이 그 처리기를 고치려 하지 않게 한다
        change["closest_existing_condition_type"] = change.pop("condition_type")
    parts = [
        "## Regulation change",
        "```json",
        json.dumps(change, ensure_ascii=False, indent=2),
        "```",
        f"## Why the engine cannot express it yet\n{why or 'The condition type is new.'}",
        "Create a NEW condition type for this rule.",
        f"## Existing condition types (do not change them)\n{', '.join(sorted(conditions))}",
    ]
    for path in (
        "be/src/policies/types.ts",
        "be/src/policies/conditions/_util.ts",
        "be/src/policies/conditions/supply_days_max.ts",
        "be/tests/policies/_helpers.ts",
        "be/tests/policies/conditions/supply_days_max.test.ts",
    ):
        parts += [f"## {path}", "```ts", target.read(path).rstrip(), "```"]
    if feedback:
        parts += ["## Your previous attempt failed", feedback]
        if previous:
            for key in ("handler_ts", "test_ts"):
                parts += [f"Previous {key}:", "```ts", previous.get(key, "").rstrip(), "```"]
        parts.append("Fix these problems and answer again with complete files.")
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "\n".join(parts)}]


def ask_for_condition(
    client: LlmClient,
    target: Target,
    delta: Delta,
    conditions: dict[str, ConditionSpec],
    feedback: str | None = None,
    previous: dict | None = None,
    why: str = "",
) -> LlmAnswer:
    messages = build_messages(target, delta, conditions, feedback, previous, why)
    return client.complete_json(messages, SCHEMA_NAME, SCHEMA, max_tokens=24_000)
