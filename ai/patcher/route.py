"""변경마다 처리 경로를 코드로 정한다(LLM 없음).

- DATA: 엔진이 이미 처리하는 조건이라 규칙 행(JSON)만 고친다(계획서 S1·S2).
- CODE: 엔진이 표현하지 못하는 새 조건이라 조건 처리기와 시험을 새로 쓴다(S3).
- ESCALATE: 대상·값이 모자라거나(S4), 출처가 서로 다르거나(S6), 규칙 삭제·검사 실패처럼 사람이
  정해야 하는 것.
- NONE: 의미 변화가 없다(S7).
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from checker.rules import VERDICTS
from patcher.delta import Delta
from patcher.target import ConditionSpec

ROUTES = ("DATA", "CODE", "ESCALATE", "NONE")
UPDATABLE = ("value", "unit", "verdict_if_triggered")
LIMIT_FIELDS = {  # 상한 조건 → 그 값과 비교하는 판단 입력(PolicyInput) 필드
    "SUPPLY_DAYS_MAX": "supplyDays",
    "TOTAL_AMOUNT_MAX": "totalAmount",
    "CONCENTRATION_MAX": "concentrationPercent",
}


@dataclass
class Route:
    kind: str
    reason: str
    rule_id: str | None = None  # UPDATE가 바꿀 기존 규칙
    risk: str | None = None  # 판정을 완화하는 변경 등 승인 때 꼭 볼 것
    retryable: bool | None = None  # 다시 실행하면 풀릴 수 있는 사람 확인 필요(LLM 호출 실패 등)

    def as_dict(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if v is not None}


def value_problem(spec: ConditionSpec, value, unit) -> tuple[str, str] | None:
    """규칙 값이 처리기에 맞지 않으면 (경로, 까닭). 맞으면 None."""
    if spec.value == "none":
        if value in (None, "") and not unit:
            return None
        return "CODE", f"값({value} {unit or ''})을 받지 않는 조건"
    if spec.value == "text":
        return None if not unit else ("CODE", f"단위({unit})를 받지 않는 조건")
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return "ESCALATE", "숫자 기준 값이 없음"
    if unit not in spec.units:
        return "ESCALATE", f"기존 처리기가 단위 {unit!r}를 다루지 못함(처리기 수정은 사람이)"
    return None


def find_rule(delta: Delta, policy: dict) -> dict | None:
    rules = policy["rules"]
    if delta.rule_id:
        return next((r for r in rules if r["rule_id"] == delta.rule_id), None)
    matches = [
        r
        for r in rules
        if r["ingredient_inn"] == delta.ingredient_inn
        and r["condition_type"] == delta.condition_type
        and r["effective_until"] is None
    ]
    return matches[0] if len(matches) == 1 else None


def route_one(delta: Delta, conditions: dict[str, ConditionSpec], policies: dict) -> Route:
    if delta.op == "NONE":
        if delta.checks_ok:
            return Route("NONE", "의미 변화 없음(문구만 바뀌었거나 규칙이 아님)")
        return Route("ESCALATE", "점검기의 인용·값 검사를 통과하지 못한 구간(사람 확인)")
    if delta.op == "UNCLASSIFIED":
        return Route("ESCALATE", "모델이 분류하지 못한 바뀐 구간(사람이 읽어야 함)")
    if delta.op == "SOURCE_ERROR":
        return Route("ESCALATE", f"공식 출처를 확인하지 못함(사람 확인): {delta.summary_ko}")
    if not delta.checks_ok:
        return Route("ESCALATE", "점검기의 인용·값 검사를 통과하지 못함(사람 확인)")
    if delta.op == "REMOVE":
        return Route("ESCALATE", "규칙 삭제는 판정을 완화하므로 사람이 정한다", delta.rule_id)
    policy = policies.get(delta.country.lower())
    if policy is None:
        return Route("ESCALATE", f"{delta.country}의 규칙 데이터가 없음")
    if delta.op == "UPDATE":
        return _route_update(delta, conditions, policy)
    return _route_add(delta, conditions, policy)


def _route_add(delta: Delta, conditions: dict[str, ConditionSpec], policy: dict) -> Route:
    if not delta.ingredient_inn:
        target = delta.applies_to or "없음"
        return Route("ESCALATE", f"대상 성분이 정해지지 않음(모델이 적은 대상: {target})")
    if not delta.condition_type:
        return Route("ESCALATE", "조건 유형이 정해지지 않음")
    if delta.verdict is not None and delta.verdict not in VERDICTS:
        return Route("ESCALATE", f"알 수 없는 판정: {delta.verdict}")
    rules = policy["rules"]
    if delta.rule_id and any(r["rule_id"] == delta.rule_id for r in rules):
        return Route("ESCALATE", f"같은 rule_id가 이미 있다: {delta.rule_id}")
    same = [
        r["rule_id"]
        for r in rules
        if r["ingredient_inn"] == delta.ingredient_inn
        and r["condition_type"] == delta.condition_type
        and r["effective_until"] is None
    ]
    if same:
        return Route(
            "ESCALATE", f"같은 성분·조건의 규칙이 이미 있다({same[0]}): 값 변경이면 UPDATE"
        )
    spec = conditions.get(delta.condition_type)
    if spec is None:
        return Route("CODE", f"엔진에 없는 조건 유형: {delta.condition_type}")
    problem = value_problem(spec, delta.value, delta.unit)
    if problem is not None:
        kind, why = problem
        if kind == "CODE":
            why = f"{delta.condition_type} 처리기로 나타낼 수 없는 규칙: {why}. 새 조건이 필요"
        return Route(kind, why)
    return Route("DATA", "엔진이 처리하는 조건이라 규칙 행만 더한다")


def _route_update(delta: Delta, conditions: dict[str, ConditionSpec], policy: dict) -> Route:
    rule = find_rule(delta, policy)
    if rule is None:
        return Route("ESCALATE", "바꿀 규칙을 찾지 못함(rule_id나 성분·조건이 맞는 규칙이 없음)")
    field = delta.field or "value"
    if field not in UPDATABLE:
        return Route("ESCALATE", f"이 필드는 자동으로 바꾸지 않는다: {field}", rule["rule_id"])
    new = delta.new if delta.new is not None else delta.value
    if field == "verdict_if_triggered":
        if new not in VERDICTS:
            return Route("ESCALATE", f"알 수 없는 판정: {new}", rule["rule_id"])
        looser = VERDICTS.index(new) > VERDICTS.index(rule["verdict_if_triggered"])
        return Route(
            "DATA",
            "판정만 바꾼다",
            rule["rule_id"],
            "판정 완화(looser): 승인 전에 원문을 꼭 확인" if looser else None,
        )
    spec = conditions.get(rule["condition_type"])
    if spec is None:
        return Route(
            "ESCALATE", "엔진이 처리하지 못하는 규칙이라 값을 바꿀 수 없음", rule["rule_id"]
        )
    value = new if field == "value" else rule["value"]
    unit = new if field == "unit" else (delta.unit or rule["unit"])
    problem = value_problem(spec, value, unit)
    if problem is not None:
        return Route("ESCALATE", f"새 값이 처리기에 맞지 않음: {problem[1]}", rule["rule_id"])
    risk = update_risk(delta, rule, field, new)
    return Route("DATA", "기존 규칙의 값만 바꾼다(코드 변경 없음)", rule["rule_id"], risk)


def computed_effect(condition_type: str, old, new) -> str | None:
    """상한·하한 조건의 값 변경이 판정을 엄격하게(stricter) 하는지, 완화하는지(looser).

    모르면 None.
    """
    numbers = all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in (old, new))
    if not numbers or old == new:
        return None
    if condition_type.endswith("_MAX"):
        return "looser" if new > old else "stricter"
    if condition_type.endswith("_MIN"):
        return "looser" if new < old else "stricter"
    return None


def update_risk(delta: Delta, rule: dict, field: str, new) -> str | None:
    """값 변경의 위험 표시. 변경에 적힌 effect(선택 필드)에 기대지 않고 값에서 계산한다."""
    if field == "unit":
        return "단위 변경: 판정이 완화되는지 원문과 함께 확인"
    effect = computed_effect(rule["condition_type"], rule.get("value"), new)
    if effect is None:
        return "완화 여부를 값으로 판단할 수 없음: 원문과 함께 확인"
    if delta.effect and delta.effect != effect:
        return (
            f"변경에 적힌 effect({delta.effect})와 값으로 계산한 결과({effect})가 다르다: 원문 확인"
        )
    if effect == "looser":
        return "기준 완화(looser, 값으로 계산): 승인 전에 원문을 꼭 확인"
    return None


def route_all(
    deltas: list[Delta], conditions: dict[str, ConditionSpec], policies: dict
) -> dict[str, Route]:
    """변경마다 경로. 같은 대상에 서로 다른 변경이 있으면(출처 충돌, S6) 모두 사람에게 보낸다."""
    ids = [d.id for d in deltas]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:  # 경로가 변경 ID로 묶이므로 겹치면 한 변경이 사라진다
        raise ValueError(f"변경 ID가 겹친다: {', '.join(duplicates)}")
    routes = {d.id: route_one(d, conditions, policies) for d in deltas}
    groups: dict[tuple, list[Delta]] = defaultdict(list)
    for delta in deltas:
        route = routes[delta.id]
        if route.kind not in ("DATA", "CODE"):
            continue
        subject = delta.ingredient_inn
        if delta.op == "UPDATE":  # 바꿀 규칙의 성분으로 묶는다
            policy = policies[delta.country.lower()]
            rule = next(r for r in policy["rules"] if r["rule_id"] == route.rule_id)
            subject = rule["ingredient_inn"]
        groups[(delta.country, delta.direction, subject)].append(delta)
    for items in groups.values():
        signatures = {_signature(d) for d in items}
        sources = {d.source_id for d in items}
        same_rule = len({routes[d.id].rule_id or d.condition_type for d in items}) < len(items)
        if len(signatures) > 1 and (len(sources) > 1 or same_rule):
            ids = ", ".join(d.id for d in items)
            for delta in items:
                routes[delta.id] = Route(
                    "ESCALATE",
                    f"같은 대상에 서로 다른 변경({ids})이 있다: 출처 충돌로 보고 사람이 정한다",
                    routes[delta.id].rule_id,
                )
    return routes


def _signature(delta: Delta) -> tuple:
    return (
        delta.op,
        delta.condition_type,
        delta.value,
        delta.unit,
        delta.verdict,
        delta.field,
        delta.new,
        delta.effective_from,
    )
