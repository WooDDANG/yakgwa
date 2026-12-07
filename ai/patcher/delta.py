"""점검 결과나 시나리오 파일을 구조화된 변경(RegulationDelta)으로 바꾼다.

팀 AI 계획서 6.3절의 중간 표현이다. 원문 차이에서 바로 패치를 만들지 않고, 대상 성분·조건·값·
시행일·원문 인용을 담은 변경을 먼저 만든 뒤 데이터 패치나 코드 패치로 넘긴다.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, fields
from pathlib import Path

from checker.capabilities import LEGACY_CONDITIONS, NOT_IN_ENGINE
from checker.source_directory import default_directory

# 점검 결과의 조건 유형(판정 엔진의 ruleType) → 데모 판단 엔진(ai/demo-target)의 조건 유형 이름.
# 하네스는 아직 데모 판단 엔진을 고치므로 점검 결과를 읽을 때 옮긴다. 데모 엔진에 없는
# ruleType(requires_review·no_restriction_found)은 그대로 두어 정책 코드 수정 경로가 판단하게 한다.
DEMO_CONDITION_OF = {
    rule_type: legacy
    for legacy, rule_type in LEGACY_CONDITIONS.items()
    if legacy
    in ("PROHIBITED", "PERMIT_REQUIRED", "CONCENTRATION_MAX", "TOTAL_AMOUNT_MAX", "SUPPLY_DAYS_MAX")
}


def demo_condition(condition_type: str) -> str:
    """점검 결과의 조건 유형을 데모 판단 엔진의 이름으로. 엔진에 없는 유형은 ""(정해지지 않음)."""
    if condition_type in ("", "NONE", NOT_IN_ENGINE):
        return ""
    return DEMO_CONDITION_OF.get(condition_type, condition_type)


OPS = ("ADD", "UPDATE", "REMOVE", "NONE", "UNCLASSIFIED", "SOURCE_ERROR")
KIND_TO_OP = {"NEW_RULE": "ADD", "VALUE_CHANGED": "UPDATE", "RULE_REMOVED": "REMOVE"}


@dataclass
class Delta:
    id: str
    # ADD · UPDATE · REMOVE · NONE(의미 변화 없음) · UNCLASSIFIED(모델이 분류 못 함)
    # · SOURCE_ERROR(공식 출처를 받지 못했거나 모양이 바뀌어 확인하지 못함)
    op: str
    country: str = "JP"
    direction: str = "IMPORT"
    ingredient_inn: str = ""  # "*"는 모든 성분, ""는 정해지지 않음
    condition_type: str = ""
    value: float | int | str | None = None
    unit: str | None = None
    product_form: str | None = None
    verdict: str | None = None  # 새 규칙의 verdict_if_triggered
    effective_from: str | None = None
    rule_id: str | None = None  # 바꿀 기존 규칙(UPDATE·REMOVE) 또는 보고서가 제안한 rule_id(ADD)
    field: str | None = None  # UPDATE: value · unit · verdict_if_triggered
    new: float | int | str | None = None  # UPDATE의 새 값
    effect: str | None = None  # UPDATE: stricter · looser
    applies_to: str = ""  # 모델이 적은 대상(성분이 아닐 때)
    source_id: str = ""
    source_url: str = ""
    quote: str = ""
    summary_ko: str = ""
    checks_ok: bool = True  # 점검기의 인용·값 검사를 통과했는가
    origin: str = ""  # 보고서의 어느 항목(또는 시나리오)에서 왔는가

    def __post_init__(self) -> None:
        if self.op not in OPS:
            raise ValueError(f"{self.id}: 알 수 없는 op {self.op!r}")

    def as_dict(self) -> dict:
        return asdict(self)


def number_or_text(value):
    """'3' → 3, '2.16' → 2.16, '' → None. 숫자가 아니면 글 그대로."""
    if value is None or isinstance(value, (int, float)):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        number = float(text)
    except ValueError:
        return text
    return int(number) if number.is_integer() else number


def _checks_ok(entry: dict) -> bool:
    return all((entry.get("checks") or {}).values())


def deltas_from_check_result(report: dict) -> list[Delta]:
    """점검 결과(변경 점검기 출력)를 변경 목록으로.

    changes·needs_review·source_alerts·llm_dismissed를 읽는다.
    """
    directory = default_directory()
    deltas: list[Delta] = []

    def add(**kwargs) -> None:
        deltas.append(Delta(id=f"D{len(deltas) + 1}", **kwargs))

    def where(entry: dict) -> dict:
        source_id = entry.get("source_id") or ""
        known = directory.resolve(source_id)
        return {
            "country": known.collection.country if known and known.collection else "JP",
            "source_id": source_id,
            "source_url": entry.get("source_url") or "",
        }

    for i, change in enumerate(report.get("changes") or []):
        origin = f"changes[{i}]"
        if change["op"] == "ADD":
            rule = change["rule"]
            add(
                op="ADD",
                country=rule["country"],
                direction=rule["direction"],
                ingredient_inn=rule["ingredient_inn"],
                condition_type=demo_condition(rule["condition_type"]),
                value=rule.get("value"),
                unit=rule.get("unit"),
                product_form=rule.get("product_form"),
                verdict=rule.get("verdict_if_triggered"),
                effective_from=rule.get("effective_from"),
                rule_id=rule["rule_id"],
                source_id=rule.get("source_id") or "",
                source_url=rule.get("source_url") or "",
                quote=rule.get("source_quote") or "",
                summary_ko=change.get("llm_summary_ko") or change.get("note") or "",
                checks_ok=_checks_ok(change),
                origin=origin,
            )
        elif change["op"] == "UPDATE":
            add(
                op="UPDATE",
                **where(change),
                rule_id=change["rule_id"],
                field=change["field"],
                new=number_or_text(change["new"]),
                effect=change.get("effect"),
                effective_from=change.get("effective_from"),
                quote=change.get("source_quote") or "",
                summary_ko=change.get("llm_summary_ko") or "",
                checks_ok=_checks_ok(change),
                origin=origin,
            )
        elif change["op"] == "REMOVE":
            add(
                op="REMOVE",
                **where(change),
                rule_id=change["rule_id"],
                quote=change.get("source_quote") or change.get("reason") or "",
                origin=origin,
            )
    for i, item in enumerate(report.get("needs_review") or []):
        origin = f"needs_review[{i}] {item.get('reason', '')}".strip()
        llm = item.get("llm")
        if llm is None:  # 모델이 보지 않았거나 분류하지 못한 바뀐 구간
            added = (item.get("change") or {}).get("added") or []
            add(
                op="UNCLASSIFIED",
                **where(item),
                quote=" / ".join(added)[:300],
                summary_ko=item.get("note") or "",
                origin=origin,
            )
            continue
        add(
            op=KIND_TO_OP.get(llm["kind"], "NONE"),
            **where(item),
            ingredient_inn=(llm.get("ingredient") or "").strip().lower(),
            condition_type=demo_condition(
                "" if llm["condition_type"] == "OTHER" else llm["condition_type"]
            ),
            value=number_or_text(llm.get("new_value")),
            unit=llm.get("unit") or None,
            effective_from=llm.get("effective_from") or None,
            rule_id=item.get("rule_id"),
            applies_to=llm.get("applies_to") or "",
            quote=llm.get("quote") or "",
            summary_ko=llm.get("summary_ko") or "",
            checks_ok=_checks_ok(item),
            origin=origin,
        )
    for i, alert in enumerate(report.get("source_alerts") or []):
        # 출처를 받지 못한 보고서가 '바꿀 것 없음'으로 끝나지 않게 한다(사람이 확인할 변경)
        add(
            op="SOURCE_ERROR",
            **where(alert),
            summary_ko=f"{alert.get('type', '')}: {alert.get('detail', '')}".strip(": "),
            origin=f"source_alerts[{i}]",
        )
    for i, item in enumerate(report.get("llm_dismissed") or []):
        llm = item.get("llm") or {}
        add(
            op="NONE",
            **where(item),
            quote=llm.get("quote") or "",
            summary_ko=llm.get("summary_ko") or "",
            checks_ok=_checks_ok(item),
            origin=f"llm_dismissed[{i}]",
        )
    return deltas


def deltas_from_list(items: list[dict], origin: str) -> list[Delta]:
    """시나리오 파일의 변경 목록. id가 없으면 D1, D2 …를 붙인다."""
    known = {f.name for f in fields(Delta)}
    ids = [item["id"] for item in items if "id" in item]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:
        raise ValueError(f"{origin}: 변경 ID가 겹친다: {', '.join(duplicates)}")
    deltas = []
    for i, item in enumerate(items):
        unknown = set(item) - known
        if unknown:
            raise ValueError(f"{origin} 변경 {i + 1}: 모르는 필드 {sorted(unknown)}")
        data = {"id": f"D{i + 1}", "origin": origin, **item}
        data["value"] = number_or_text(data.get("value"))
        data["new"] = number_or_text(data.get("new"))
        deltas.append(Delta(**data))
    return deltas


def load_deltas(path: Path) -> tuple[dict, list[Delta]]:
    """점검 결과(JSON)나 시나리오 파일({"deltas": [...]})을 읽는다. (설명, 변경 목록)"""
    data = json.loads(path.read_text(encoding="utf-8"))
    if "deltas" in data:
        meta = {key: value for key, value in data.items() if key != "deltas"}
        return meta, deltas_from_list(data["deltas"], data.get("id", path.stem))
    meta = {"id": path.stem, "title": f"점검 결과 {data.get('report_id', path.name)}"}
    return meta, deltas_from_check_result(data)
