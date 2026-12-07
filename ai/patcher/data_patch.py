"""DATA 경로: 규칙 데이터(data/policies/<나라>.json)를 코드로 고친다(LLM 없음).

시행일이 있는 값 변경은 기존 행을 지우지 않고 시행 전날로 닫은 뒤 새 행을 더한다. 여행일에 따라
옛 규칙과 새 규칙이 나뉘어 적용된다(계획서 5.1절의 effectiveFrom·effectiveUntil).
"""

from __future__ import annotations

from datetime import date, timedelta

from checker.capabilities import engine_condition
from checker.compare import RULE_SUFFIX, rule_slug
from patcher.delta import Delta
from patcher.route import Route


def new_rule_id(delta: Delta, condition_type: str) -> str:
    subject = "all" if delta.ingredient_inn == "*" else rule_slug(delta.ingredient_inn)
    # 데모 판단 엔진의 조건 유형 이름(PERMIT_REQUIRED 등)도 판정 엔진의 ruleType으로 맞춰 찾는다
    suffix = RULE_SUFFIX.get(
        engine_condition(condition_type), condition_type.lower().replace("_", "-")
    )
    return f"{delta.country}-{delta.direction}-{subject}-{suffix}"


def new_rule(
    delta: Delta,
    today: str,
    condition_type: str | None = None,
    value=None,
    unit: str | None = None,
    verdict: str | None = None,
) -> dict:
    """새 규칙 행. 코드 패치(CODE)는 모델이 정한 조건 유형·값을 넘긴다."""
    condition = condition_type or delta.condition_type
    return {
        "rule_id": delta.rule_id or new_rule_id(delta, condition),
        "country": delta.country,
        "direction": delta.direction,
        "ingredient_inn": delta.ingredient_inn,
        "condition_type": condition,
        "value": delta.value if value is None else value,
        "unit": delta.unit if unit is None else (unit or None),
        "product_form": delta.product_form,
        "verdict_if_triggered": verdict or delta.verdict or "APPROVAL_REQUIRED",
        "effective_from": delta.effective_from,
        "effective_until": None,
        "source_id": delta.source_id,
        "source_url": delta.source_url,
        "source_quote": delta.quote,
        "checked_at": today,
    }


def day_before(day: str) -> str:
    return (date.fromisoformat(day) - timedelta(days=1)).isoformat()


def apply_data(policy: dict, delta: Delta, route: Route, today: str) -> str:
    """policy를 고친다. 무엇을 했는지 한 줄로 돌려준다."""
    rules = policy["rules"]
    if delta.op == "ADD":
        rule = new_rule(delta, today)
        if any(r["rule_id"] == rule["rule_id"] for r in rules):
            raise ValueError(f"rule_id가 이미 있다: {rule['rule_id']}")
        rules.append(rule)
        return f"규칙 추가 {rule['rule_id']}"
    if delta.op != "UPDATE" or route.rule_id is None:
        raise ValueError(f"{delta.id}: 데이터로 처리할 수 없는 변경")
    index = next(i for i, r in enumerate(rules) if r["rule_id"] == route.rule_id)
    old = rules[index]
    field = delta.field or "value"
    new = delta.new if delta.new is not None else delta.value
    changes = {field: new}
    if field == "value" and delta.unit and delta.unit != old["unit"]:
        changes["unit"] = delta.unit
    source = {
        "source_id": delta.source_id or old["source_id"],
        "source_url": delta.source_url or old["source_url"],
        "source_quote": delta.quote or old["source_quote"],
        "checked_at": today,
    }
    starts = delta.effective_from
    if starts and starts != old["effective_from"]:
        if old["effective_from"] and old["effective_from"] >= starts:
            raise ValueError(f"{old['rule_id']}: 새 시행일 {starts}이 기존 시행일보다 이르다")
        old["effective_until"] = day_before(starts)
        rule = {
            **old,
            **changes,
            **source,
            "rule_id": f"{old['rule_id']}@{starts}",
            "effective_from": starts,
            "effective_until": None,
        }
        rules.insert(index + 1, rule)
        what = ", ".join(f"{k} {old[k]!r}→{v!r}" for k, v in changes.items())
        return (
            f"{old['rule_id']}를 {old['effective_until']}까지로 닫고 {rule['rule_id']} 추가({what})"
        )
    what = ", ".join(f"{k} {old[k]!r}→{v!r}" for k, v in changes.items())
    old.update(changes)
    old.update(source)
    return f"{old['rule_id']} 수정({what})"
