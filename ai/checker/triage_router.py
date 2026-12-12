"""분류(triage) 결과를 기존 규칙과 대조해 변경안·사람 확인·기각으로 라우팅한다."""

from __future__ import annotations

from checker.capabilities import NOT_IN_ENGINE, VALUE_TYPES, Capabilities
from checker.compare import RULE_SUFFIX, VERDICT_OF, cites, cites_line, rule_slug
from checker.tables import number as parse_number
from checker.tables import term_key
from checker.triage_models import DISMISS_KINDS, Item, back_to_people
from checker.triage_verify import (
    _in_unit,
    _number,
    _period_relation,
    contradicts_itself,
    logic_type_of,
    normalise_finding,
    rule_terms,
    same_numbers,
    same_period,
    unit_numbers,
    verify,
)
from llm.client import LlmAnswer


def _chosen(entry: dict) -> dict:
    """항목의 AI 로직 유형을 규칙 변경에도 옮긴다."""
    return {key: entry[key] for key in ("ai_logic_type",) if key in entry}


class _SourceTriage:
    def __init__(
        self,
        source,
        url,
        items,
        answer: LlmAnswer,
        ruleset,
        result,
        today,
        capabilities: Capabilities | None = None,
        incomplete_policy: str | None = None,
        logic_types: list[dict] | None = None,
    ):
        self.logic_types = logic_types or []
        self.incomplete_policy = incomplete_policy
        self.source = source
        self.url = url
        self.items = {item.number: item for item in items}
        self.answer = answer
        self.ruleset = ruleset
        self.result = result
        self.today = today
        self.capabilities = capabilities
        self.ingredients = frozenset(
            name
            for rule in ruleset.rules
            if cites(rule, source)
            for name in ruleset.terms(rule.get("ingredient_inn") or "")
            if name
        )

    def entry(self, finding: dict, item: Item, checks: dict) -> dict:
        llm = {key: finding[key] for key in finding if key != "change"}
        llm["model"] = self.answer.served_by
        chosen = finding.get("logic_type")
        return {
            "source_id": self.source.id,
            "source_url": self.url,
            "part": item.number,
            "origin": item.origin,
            "rule_id": item.rule_id,
            "change": item.as_change(),
            "llm": llm,
            "checks": checks,
            **({"ai_logic_type": chosen} if chosen else {}),
        }

    def review(self, kind: str, reason: str, note: str, entry: dict) -> None:
        if self.incomplete_policy and self.incomplete_policy != note:
            note = f"{note}. {self.incomplete_policy}"
        self.result.needs_review.append({"type": kind, "reason": reason, "note": note, **entry})

    def run(self) -> None:
        found = []
        for raw in self.answer.data.get("items", []):
            item = self.items.get(raw.get("change")) if isinstance(raw, dict) else None
            if item is None:
                continue  # 없는 번호를 가리키는 답은 버린다(그 구간은 아래에서 사람에게 간다)
            finding = normalise_finding(raw, self.capabilities)
            if chosen := logic_type_of(raw, item, self.logic_types):
                finding["logic_type"] = chosen
            found.append((finding, item, verify(finding, item)))
        # 바뀐 줄을 읽은 답이 있는 구간. 이 구간에서 그대로인 옆 글만 인용한 답은 바뀌지 않은
        # 규정을 새 규칙으로 본 것이라 넘긴다. 그런 답뿐이면 코드 검사 실패로 사람에게 간다
        read = {
            item.number
            for _, item, checks in found
            if checks["quote_found"] and checks.get("quote_in_change", True)
        }
        for finding, item, checks in found:
            if checks.get("quote_in_change", True) or item.number not in read:
                self.route(finding, item, checks)
            else:
                note = "바뀌지 않은 옆 글을 인용한 답이라 넘긴다"
                self.result.dismissed.append({**self.entry(finding, item, checks), "note": note})
        classified = {item.number for _, item, _ in found}
        for number, item in self.items.items():
            if number not in classified:
                self.unclassified(item)

    def unclassified(self, item: Item) -> None:
        why = "모델이 이 구간을 분류하지 않았다"
        if self.incomplete_policy:
            why = f"{why}. {self.incomplete_policy}"
        back_to_people(self.result, self.source, self.url, item, why)

    def route(self, finding: dict, item: Item, checks: dict) -> None:
        entry = self.entry(finding, item, checks)
        kind, condition = finding["kind"], finding["condition_type"]
        if kind in DISMISS_KINDS:
            before, after = unit_numbers(item.removed), unit_numbers(item.added)
            if contradicts_itself(finding):
                self.review(
                    "UNCLEAR",
                    "LLM_INCONSISTENT",
                    "모델이 규칙 변경이 아니라면서 시행일·조건·값을 적었다",
                    entry,
                )
            elif not same_numbers(before, after):
                self.review(
                    "UNCLEAR",
                    "NUMBERS_CHANGED",
                    "모델은 규칙 변경이 아니라고 했지만 기간·함량 같은 숫자가 바뀌었다",
                    entry,
                )
            elif rule_terms(item.removed, self.ingredients) != rule_terms(
                item.added, self.ingredients
            ):
                self.review(
                    "UNCLEAR",
                    "RULE_TERMS_CHANGED",
                    "모델은 규칙 변경이 아니라고 했지만 금지·허가 표현이나 규제 대상 이름이"
                    " 바뀌었다",
                    entry,
                )
            elif not checks["quote_found"]:
                note = "인용이 원문에 없거나 너무 짧다"
                self.review("UNCLEAR", "LLM_CHECK_FAILED", note, entry)
            else:
                self.result.dismissed.append(entry)
            return
        if not all(checks.values()):
            failed = [name for name, ok in checks.items() if not ok]
            self.review("UNCLEAR", "LLM_CHECK_FAILED", f"코드 검사 실패: {failed}", entry)
            return
        if kind == "VALUE_CHANGED" and same_period(finding) and self.same_meaning(item):
            entry["llm"] = {**entry["llm"], "kind": "WORDING_ONLY"}
            note = "모델은 값 변경이라 했지만 같은 기간을 다른 단위로 적었다"
            self.result.dismissed.append({**entry, "note": note})
            return
        if condition == NOT_IN_ENGINE:
            self.review(
                "NEW_CONDITION_TYPE",
                "LLM_NEW_CONDITION",
                "엔진에 없는 유형: 판정 엔진의 어느 규칙 유형(ruleType)으로도 나타낼 수 없는"
                " 조건이다(예: 서류·제형 조건). 사람이 규정과 엔진 지원 여부를 확인한다",
                entry,
            )
            return
        if self.incomplete_policy is not None:
            self.review("UNCLEAR", "INCOMPLETE_POLICY_COMPARISON", self.incomplete_policy, entry)
            return
        if kind == "RULE_REMOVED":
            self.review("UNCLEAR", "LLM_RULE_REMOVED", "규칙 삭제는 사람이 확인한다", entry)
            return
        rule = self.matching_rule(finding)
        new_value = _number(finding["new_value"]) if finding["new_value"] else None
        shared = [] if rule is not None else self.shared_target_rules(finding, item)
        if rule is not None and condition in VALUE_TYPES and new_value is not None:
            self.update_value(rule, finding, entry, new_value)
        elif shared and new_value is not None:
            for found, value in shared:
                self.update_value(found, {**finding, "unit": found["unit"]}, entry, value)
        elif rule is None and finding["ingredient"] and self.addable(condition, new_value):
            self.add_rule(finding, entry, new_value)
        else:
            self.review(
                "UNCLEAR",
                "LLM_RULE_CHANGE",
                "규칙 행으로 바로 옮길 수 없다(대상이 성분 하나가 아니거나 값이 없음)",
                entry,
            )

    def same_meaning(self, item: Item) -> bool:
        """바뀐 줄 앞뒤로 기간·함량 같은 숫자와 금지·허가 표현·규제 대상 이름이 같은가."""
        return same_numbers(unit_numbers(item.removed), unit_numbers(item.added)) and rule_terms(
            item.removed, self.ingredients
        ) == rule_terms(item.added, self.ingredients)

    def matching_rule(self, finding: dict) -> dict | None:
        if not finding["ingredient"]:
            return None
        key = term_key(finding["ingredient"])
        for rule in self.ruleset.rules:
            if (
                cites(rule, self.source)
                and rule["condition_type"] == finding["condition_type"]
                and key in self.ruleset.terms(rule["ingredient_inn"])
            ):
                return rule
        return None

    def shared_target_rules(self, finding: dict, item: Item) -> list[tuple[dict, int | float]]:
        """성분이 정해지지 않은 값 변경을 받을 규정: 바뀐 줄을 근거로 들고 모델 답의 이전 값과 같은
        값을 가진 규정과 규칙 단위의 새 값.

        값만 맞추면 같은 페이지의 다른 줄(예: 영문 안내의 주사제 "Up to 1 month supply")이 같은
        값의 다른 규정(처방약 30일)에 붙는다. 그래서 규칙의 근거가 바뀐 줄을 가리켜야 한다.
        성분이 아닌 대상의 규정은 성분 `*` 행 하나다. 성분군처럼 성분마다 행이 있는 정책 원본
        규정은 행을 모아 규정 전체의 변경(`<규정 ID>:*`) 하나로 맞춘다(예: 마약단속부 안내의
        "psychotropics more than 1 month supply" → 성분군 규정 jp-psychotropic-one-month).
        """
        condition = finding["condition_type"]
        if finding["ingredient"] or condition not in VALUE_TYPES:
            return []
        found, regulations = [], set()
        for rule in self.ruleset.rules:
            if rule["condition_type"] != condition or not cites_line(
                rule, self.source, item.removed
            ):
                continue
            if rule.get("ingredient_inn") != "*":
                regulation = rule.get("regulation_id")
                if "cited_text" not in rule or regulation is None or regulation in regulations:
                    continue  # 근거 글을 모르는 데모 형식 규칙은 성분 행으로 맞추지 않는다
                rule = {**rule, "rule_id": f"{regulation}:*", "ingredient_inn": "*"}
            regulations.add(rule.get("regulation_id"))
            old = _in_unit(finding["old_value"], finding["old_unit"], rule.get("unit"))
            new = _in_unit(finding["new_value"], finding["new_unit"], rule.get("unit"))
            value = rule.get("value")
            if None not in (old, new, value) and float(value) == old:
                found.append((rule, parse_number(new)))
        return found

    @staticmethod
    def addable(condition: str, value: float | None) -> bool:
        if condition in ("prohibited", "approval_required"):
            return True
        return condition in VALUE_TYPES and value is not None

    def update_value(self, rule: dict, finding: dict, entry: dict, new_value) -> None:
        unit = finding["unit"] or rule.get("unit")
        if rule.get("value") == new_value and rule.get("unit") == unit:
            self.result.dismissed.append(
                {**entry, "note": f"이미 규칙에 반영됨: {rule['rule_id']}"}
            )
            return
        old = rule.get("value")
        effect = None
        if old is not None and unit == rule.get("unit"):
            effect = "stricter" if float(new_value) < float(old) else "looser"
        for name, before, after in (("value", old, new_value), ("unit", rule.get("unit"), unit)):
            if before != after:
                self.result.changes.append(
                    {
                        "op": "UPDATE",
                        "part": entry["part"],
                        "rule_id": rule["rule_id"],
                        "field": name,
                        "old": before,
                        "new": after,
                        "effect": effect if name == "value" else None,
                        "effective_from": finding["effective_from"] or None,
                        "source_id": self.source.id,
                        "source_url": self.url,
                        "source_quote": finding["quote"],
                        "checks": entry["checks"],
                        "extracted_by": self.answer.served_by,
                        "llm_summary_ko": finding["summary_ko"],
                        **_chosen(entry),
                    }
                )

    def add_rule(self, finding: dict, entry: dict, new_value) -> None:
        condition = finding["condition_type"]
        inn = finding["ingredient"]
        if self.ruleset.format == "policy-source":
            key = term_key(inn)
            candidates = [
                rule
                for rule in self.ruleset.import_rules(self.source.country)
                if key in self.ruleset.terms(rule["ingredient_inn"])
                or (rule["ingredient_inn"] == "*" and rule["condition_type"] == condition)
            ]
            if candidates:
                start = finding["effective_from"]
                comparisons = [
                    {
                        "regulation_id": rule["regulation_id"],
                        "condition_type": rule["condition_type"],
                        "applies_to": rule.get("applies_to"),
                        "ingredient_inn": rule["ingredient_inn"],
                        "value": rule.get("value"),
                        "unit": rule.get("unit"),
                        "effective_from": rule.get("effective_from"),
                        "effective_until": rule.get("effective_until"),
                        "source_ids": rule["source_ids"],
                        "policy_record": rule.get("policy_record"),
                        "period_relation": _period_relation(rule.get("effective_until"), start),
                    }
                    for rule in candidates
                ]
                ids = sorted({candidate["regulation_id"] for candidate in comparisons})
                ended = sorted(
                    {
                        candidate["regulation_id"]
                        for candidate in comparisons
                        if candidate["period_relation"] == "ENDED_BEFORE_PROPOSED_START"
                    }
                )
                note = (
                    "신규 규정인지 확인하려면 기존 규정의 적용 범위와 근거를 대조해야 한다: "
                    + ", ".join(ids)
                )
                if ended:
                    note += ". 모델이 제시한 시행일 전에 끝나는 기존 규정: " + ", ".join(ended)
                self.review(
                    "UNCLEAR",
                    "EXISTING_POLICY_COMPARISON",
                    note,
                    {**entry, "policy_candidates": comparisons},
                )
                return
        rule_id = f"{self.source.country}-IMPORT-{rule_slug(inn)}-{RULE_SUFFIX[condition]}"
        if any(rule["rule_id"] == rule_id for rule in self.ruleset.rules):
            self.review("UNCLEAR", "RULE_ID_TAKEN", f"제안할 rule_id가 이미 있다: {rule_id}", entry)
            return
        self.result.changes.append(
            {
                "op": "ADD",
                "part": entry["part"],
                "rule": {
                    "rule_id": rule_id,
                    "country": self.source.country,
                    "direction": "IMPORT",
                    "ingredient_inn": inn,
                    "condition_type": condition,
                    "value": new_value if condition in VALUE_TYPES else None,
                    "unit": (finding["unit"] or None) if condition in VALUE_TYPES else None,
                    "product_form": None,
                    "verdict_if_triggered": VERDICT_OF[condition],
                    "effective_from": finding["effective_from"] or None,
                    "effective_until": None,
                    "source_id": self.source.id,
                    "source_url": self.url,
                    "source_quote": finding["quote"],
                    "checked_at": self.today,
                },
                "source_id": self.source.id,
                "source_url": self.url,
                "source_quote": finding["quote"],
                "checks": entry["checks"],
                "extracted_by": self.answer.served_by,
                "llm_summary_ko": finding["summary_ko"],
                **_chosen(entry),
                "note": "LLM이 바뀐 문단에서 뽑은 규칙 초안이다. 성분명(INN)과 판정을 확인한다",
            }
        )
