"""판정 엔진의 capability 목록을 읽는다(#268).

capability 목록(저장소 루트 `contracts/capabilities/rule-types.json`)은 BE 판정 엔진의 규칙
handler 목록(`be/src/policies/rule-handlers.ts`)에서 `pnpm run contracts:generate`로 만든
생성물이다. 규칙 유형(`ruleType`)마다 설명, 받는 적용 대상 유형, 파라미터 JSON Schema,
요구할 수 있는 입력이 있다.

점검기의 조건 유형(`condition_type`)은 이 목록의 `ruleType`을 그대로 쓴다. 분류 프롬프트의
조건 유형과 설명, 규칙 행 검사의 조건 유형 목록이 모두 여기서 나온다. 판정 엔진이 나타낼 수
없는 조건(서류 조건, 제형 조건 등)은 `NOT_IN_ENGINE`(엔진에 없는 유형)으로 분류해 사람 확인
필요로 보낸다.

규칙 유형·적용 대상 유형·파라미터·입력을 capability 목록과 대조하는 검사는 `Capabilities.support`
하나다(아래 `Capabilities`의 목록 없을 때 정책을 본다).
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from jsonschema import Draft202012Validator

# 저장소 기준 capability 목록 경로(기준 커밋의 파일 묶음에서 찾는 이름)
CAPABILITIES_REF = "contracts/capabilities/rule-types.json"
CAPABILITIES_PATH = Path(__file__).resolve().parents[2] / CAPABILITIES_REF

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


class Capabilities:
    """판정 엔진의 capability 목록 하나와 그 목록으로 하는 규칙 지원 검사.

    점검기(분류 프롬프트·규칙 행 검사), DATA 적용(`patcher.delta_apply`), 유지보수 실행
    (`patcher.backend`), 연구 에이전트 도구(`researcher.tools.policy.check_rule_support`)가
    모두 이 모듈로 capability 목록을 읽고 검사한다.

    목록이 없을 때의 정책은 하나다: 기준 커밋의 파일 묶음에 목록이 없으면(#268 전 커밋) 이 저장소
    작업 트리의 목록(`CAPABILITIES_PATH`)을 쓴다(`from_files`). 목록이 있는데 읽을 수 없으면
    이유와 함께 ValueError로 실패한다.
    """

    def __init__(self, items: tuple[RuleCapability, ...], origin: str):
        if not items:
            raise ValueError(f"판정 엔진 capability 목록({origin})에 규칙 유형이 없다")
        self.items = items
        self.origin = origin
        self._by_type = {item.rule_type: item for item in items}

    @classmethod
    def parse(cls, content: bytes | str, origin: str = CAPABILITIES_REF) -> Capabilities:
        """capability 목록 파일 내용을 읽는다. 형식이 다르면 이유와 함께 실패한다."""
        try:
            data = json.loads(content)
            items = tuple(
                RuleCapability(
                    rule_type=item["ruleType"],
                    description=item["description"],
                    accepted_targets=tuple(item["acceptedTargets"]),
                    parameters=item["parameters"],
                    possible_inputs=tuple(item["possibleInputs"]),
                )
                for item in data["ruleTypes"]
            )
        except (ValueError, KeyError, TypeError) as exc:
            raise ValueError(
                f"판정 엔진 capability 목록({origin})을 읽지 못했다: {exc!r}."
                " 저장소 루트에서 `pnpm run contracts:generate`로 다시 만든다"
            ) from exc
        return cls(items, origin)

    @classmethod
    def load(cls, path: Path = CAPABILITIES_PATH) -> Capabilities:
        """파일에서 capability 목록을 읽는다. 파일이 없어도 이유와 함께 실패한다."""
        try:
            content = path.read_bytes()
        except OSError as exc:
            raise ValueError(
                f"판정 엔진 capability 목록({path})을 읽지 못했다: {exc!r}."
                " 저장소 루트에서 `pnpm run contracts:generate`로 다시 만든다"
            ) from exc
        return cls.parse(content, str(path))

    @classmethod
    def from_files(cls, files: Mapping[str, bytes | None]) -> Capabilities:
        """기준 커밋의 파일 묶음(저장소 기준 경로 → 내용)의 capability 목록.

        목록이 없는 커밋이면 작업 트리의 목록을 쓴다(위 정책).
        """
        content = files.get(CAPABILITIES_REF)
        if content is None:
            return DEFAULT
        return cls.parse(content)

    @property
    def rule_types(self) -> tuple[str, ...]:
        return tuple(item.rule_type for item in self.items)

    @property
    def value_types(self) -> tuple[str, ...]:
        """기준 값이 있는 규칙 유형(함유 비율·수량·며칠분 상한)"""
        return tuple(item.rule_type for item in self.items if item.needs_value)

    def get(self, rule_type: str, *, legacy: bool = False) -> RuleCapability | None:
        """규칙 유형의 capability. legacy면 예전 조건 유형 이름도 옮겨 찾는다."""
        return self._by_type.get(engine_condition(rule_type) if legacy else rule_type)

    def support(
        self,
        rule_type: str,
        target_type: str | None = None,
        parameters: object = None,
        inputs: Iterable[str] = (),
        *,
        legacy: bool = False,
    ) -> list[str]:
        """판정 엔진이 이 규칙을 나타낼 수 없는 이유. 빈 목록이면 지원한다.

        target_type이 None이면 적용 대상 유형을, parameters가 None이면 파라미터 모양을 보지 않는다.
        legacy면 예전 조건 유형 이름도 받는다(정책 원본 파일과 도구 입력은 ruleType만 받는다).
        """
        capability = self.get(rule_type, legacy=legacy)
        if capability is None:
            return [f"판정 엔진에 없는 규칙 유형이다: {rule_type}"]
        rule_type = capability.rule_type
        reasons = []
        if target_type is not None and target_type not in capability.accepted_targets:
            reasons.append(f"target.type {target_type}은 {rule_type}의 적용 대상 유형이 아니다")
        if parameters is not None:
            for error in Draft202012Validator(capability.parameters).iter_errors(parameters):
                where = "/".join(map(str, error.absolute_path))
                reasons.append(
                    f"parameters{'/' + where if where else ''}가 {rule_type} 형식과 맞지 않는다"
                    f"({error.message})"
                )
        missing = [i for i in inputs if i not in capability.possible_inputs]
        if missing:
            reasons.append(
                f"{rule_type}이 요구할 수 없는 입력이다: {', '.join(missing)}"
                " (새 입력은 판정 엔진이 이해한다고 가정하지 않는다)"
            )
        return reasons


def load_capabilities(path: Path = CAPABILITIES_PATH) -> tuple[RuleCapability, ...]:
    """capability 목록의 규칙 유형들을 읽는다. 파일이 없거나 형식이 다르면 이유와 함께 실패한다."""
    return Capabilities.load(path).items


DEFAULT = Capabilities.load()  # 작업 트리의 capability 목록
CAPABILITIES = DEFAULT.items
RULE_TYPES = DEFAULT.rule_types
# 기준 값이 있는 규칙 유형(함유 비율·수량·며칠분 상한)
VALUE_TYPES = DEFAULT.value_types


def engine_condition(name: str) -> str:
    """예전 조건 유형 이름을 판정 엔진의 ruleType으로 옮긴다. 이미 ruleType이면 그대로다."""
    return LEGACY_CONDITIONS.get(name, name)
