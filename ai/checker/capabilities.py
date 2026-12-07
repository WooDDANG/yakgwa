"""판정 엔진의 capability 목록을 읽는다(#268).

capability 목록(저장소 루트 `contracts/capabilities/rule-types.json`)은 BE 판정 엔진의 규칙
handler 목록(`be/src/policies/rule-handlers.ts`)에서 `pnpm run contracts:generate`로 만든
생성물이다. 규칙 유형(`ruleType`)마다 설명, 받는 적용 대상 유형, 파라미터 JSON Schema,
요구할 수 있는 입력이 있다.

점검기의 조건 유형(`condition_type`)은 이 목록의 `ruleType`을 그대로 쓴다. 분류 프롬프트의
조건 유형과 설명, 규칙 행 검사의 조건 유형 목록이 모두 여기서 나온다. 판정 엔진이 나타낼 수
없는 조건(서류 조건, 제형 조건 등)은 `NOT_IN_ENGINE`(엔진에 없는 유형)으로 분류해 사람 확인
필요로 보낸다.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

CAPABILITIES_PATH = (
    Path(__file__).resolve().parents[2] / "contracts" / "capabilities" / "rule-types.json"
)

# 판정 엔진의 어느 규칙 유형으로도 나타낼 수 없는 조건(엔진에 없는 유형)
NOT_IN_ENGINE = "NOT_IN_ENGINE"

# 점검기가 예전에 쓰던 조건 유형 이름 → 판정 엔진의 ruleType.
# 데모 형식 규칙(ai/demo-target, ai/examples)과 저장해 둔 모델 답은 예전 이름을 쓰므로
# 읽을 때 옮긴다.
LEGACY_CONDITIONS = {
    "PROHIBITED": "prohibited",
    "PERMIT_REQUIRED": "approval_required",
    "CONCENTRATION_MAX": "concentration_limit",
    "TOTAL_AMOUNT_MAX": "quantity_limit",
    "SUPPLY_DAYS_MAX": "days_supply_limit",
    "REVIEW_REQUIRED": "requires_review",
    "NO_RESTRICTION": "no_restriction_found",
    "PRODUCT_FORM_LIMIT": NOT_IN_ENGINE,
    "DOCUMENT_REQUIRED": NOT_IN_ENGINE,
    "OTHER": NOT_IN_ENGINE,
}


@dataclass(frozen=True)
class RuleCapability:
    """판정 엔진의 규칙 유형 하나."""

    rule_type: str
    description: str
    accepted_targets: tuple[str, ...]
    parameters: dict  # 파라미터 JSON Schema
    possible_inputs: tuple[dict, ...]

    @property
    def needs_value(self) -> bool:
        """기준 값(상한 등)을 파라미터로 받는가. 받지 않으면 적용되기만 하면 판정이 정해진다."""
        return bool(self.parameters.get("required"))


def load_capabilities(path: Path = CAPABILITIES_PATH) -> tuple[RuleCapability, ...]:
    """capability 목록을 읽는다. 파일이 없거나 형식이 다르면 이유와 함께 실패한다."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        capabilities = tuple(
            RuleCapability(
                rule_type=item["ruleType"],
                description=item["description"],
                accepted_targets=tuple(item["acceptedTargets"]),
                parameters=item["parameters"],
                possible_inputs=tuple(item["possibleInputs"]),
            )
            for item in data["ruleTypes"]
        )
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ValueError(
            f"판정 엔진 capability 목록({path})을 읽지 못했다: {exc!r}."
            " 저장소 루트에서 `pnpm run contracts:generate`로 다시 만든다"
        ) from exc
    if not capabilities:
        raise ValueError(f"판정 엔진 capability 목록({path})에 규칙 유형이 없다")
    return capabilities


CAPABILITIES = load_capabilities()
RULE_TYPES = tuple(capability.rule_type for capability in CAPABILITIES)
# 기준 값이 있는 규칙 유형(함유 비율·수량·며칠분 상한)
VALUE_TYPES = tuple(c.rule_type for c in CAPABILITIES if c.needs_value)


def engine_condition(name: str) -> str:
    """예전 조건 유형 이름을 판정 엔진의 ruleType으로 옮긴다. 이미 ruleType이면 그대로다."""
    return LEGACY_CONDITIONS.get(name, name)
