"""규칙 데이터와 표 출처의 행을 대조해 변경 항목을 만든다(AI 없음).

제안서 5장의 4단계(표 비교)와 7단계(대조)다.
- changes: 표의 행만으로 새 값을 완전히 정할 수 있는 규칙 추가(ADD)·수정(UPDATE)·삭제(REMOVE)
- needs_review: 사람이 판단해야 하는 경우. type은 제안서대로 UNCLEAR이고, reason에 까닭을 적는다.
  코드 검사(checks)를 하나라도 통과하지 못한 변경도 여기로 보낸다.

규칙은 BE 출처 ID로 출처를 가리킨다(ADR-0011). 실제 정책 원본에서 옮긴 규칙은 evidence[].sourceId를
source_ids로, 데모 형식 규칙은 source_id 하나를 가진다. 주소로 출처를 맞추지 않는다.
규칙의 성분(ingredient_inn)과 ingredient_aliases의 이름을 표 행의 별명과 맞춘다.
실제 정책 원본에는 성분 표기 표(checker.ingredient_names, #367)를 써서 모든 언어의 표기를 INN으로
바꿔 맞춘다. 표에 없는 INN이나 표기는 사람 검토로 보내고 이유를 남긴다.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field

from checker.capabilities import VALUE_TYPES
from checker.config import Source
from checker.normalize import squash
from checker.rules import SOURCE_ONLY_CONDITIONS, VERDICTS, RuleSet, stricter
from checker.tables import _GREEK, split_names

# 조건 유형(판정 엔진의 ruleType)별 판정(제안서 3.2절의 예를 따름). 팀 확인이 필요한 매핑이다.
# 기준 값이 있는 유형은 넘었을 때(onExceed)의 판정이다. 판단 보류·제한 미발견
# (SOURCE_ONLY_CONDITIONS)은 표 행이나 모델 답에서 새 규칙으로 만들지 않으므로 없다.
VERDICT_OF = {
    "prohibited": "PROHIBITED",
    "approval_required": "APPROVAL_REQUIRED",
    "concentration_limit": "APPROVAL_REQUIRED",
    "quantity_limit": "APPROVAL_REQUIRED",
    "days_supply_limit": "APPROVAL_REQUIRED",
    "count_limit": "APPROVAL_REQUIRED",
}
# 제안하는 rule_id의 끝(예: JP-IMPORT-codeine-permit)
RULE_SUFFIX = {
    "prohibited": "prohibited",
    "approval_required": "permit",
    "concentration_limit": "conc",
    "quantity_limit": "amount",
    "days_supply_limit": "days",
    "count_limit": "count",
}
_MASS_MG = {"mg": 1, "g": 1000}


@dataclass(frozen=True)
class Expectation:
    """표의 행이 뜻하는 규칙 조건."""

    condition_type: str
    value: int | float | None = None
    unit: str | None = None

    @property
    def verdict(self) -> str:
        return VERDICT_OF[self.condition_type]


@dataclass
class Comparison:
    changes: list[dict] = field(default_factory=list)
    needs_review: list[dict] = field(default_factory=list)
    coverage: list[dict] = field(default_factory=list)  # 출처별 표 행 수와 규칙이 있는 행 수


def expectations(source: Source, row: dict) -> list[Expectation] | None:
    """표의 행 하나가 뜻하는 규칙 조건.

    None은 분류·금지 표시로 조건을 정할 수 없다는 뜻(사람 검토)이고, []는 이 표만으로는
    값을 정할 수 없다는 뜻이다(향정신약의 휴대 총량은 수량 표에서 정한다).
    """
    if source.table == "ncd_psychotropic_limits":
        return [Expectation("quantity_limit", row["amount"], row["unit"])]
    if row["prohibited"] is None:
        return None
    if row["prohibited"]:
        return [Expectation("prohibited")]
    types = {source.category_rules.get(category) for category in row["categories"]}
    if len(types) != 1 or None in types:
        return None
    (condition_type,) = types
    if condition_type not in VERDICT_OF:
        return None
    if condition_type == "quantity_limit":
        return []
    if row.get("exclusion_max_percent") is not None:
        return [Expectation("concentration_limit", row["exclusion_max_percent"], "%")]
    return [Expectation(condition_type)]


def cites(rule: dict, source: Source) -> bool:
    """규칙이 이 출처를 근거로 하는가. 점검 출처 ID와 규칙의 출처 ID가 같아야 한다.

    같은 문서인지는 BE 출처 ID로만 정한다.
    """
    if "source_ids" in rule:
        # 실제 정책 원본: evidence의 sourceId(BE 출처 ID)
        return source.id in rule["source_ids"]
    # 데모 형식 규칙: 예전 점검기 출처 ID는 읽을 때(checker.rules) 지금 ID로 옮겼다
    return rule.get("source_id") == source.id


# 이보다 짧은 줄(글머리표·공백을 뺀 글자 수)은 근거를 가리는 데 쓰지 않는다(점검기 인용 기준과 같다)
MIN_LINE_CHARS = 8


def cites_line(rule: dict, source: Source, lines: list[str]) -> bool:
    """규칙의 근거(인용·위치 글)가 이 출처의 바뀐 줄 중 하나를 가리키는가.

    줄 앞의 글머리표(◆, * 등)는 보지 않고, 줄이 근거 글 안에 있거나 근거 인용이 줄 안에 있으면
    가리킨다고 본다. 근거 글을 모르는 데모 형식 규칙은 출처만 본다(`cites`).
    """
    if "cited_text" not in rule:
        return cites(rule, source)
    texts = [squash(text) for text in rule["cited_text"].get(source.id, [])]
    keys = [re.sub(r"^\W+", "", squash(line)) for line in lines]
    return any(
        len(key) >= MIN_LINE_CHARS and (key in text or text in key)
        for key in keys
        for text in texts
        if text
    )


def public(row: dict) -> dict:
    """보고서용 행(대조용 키는 뺀다)."""
    return {k: v for k, v in row.items() if k not in ("key", "aliases")}


def _same_amount(old_value, old_unit, new_value, new_unit) -> bool:
    if old_value is None or new_value is None:
        return old_value == new_value and old_unit == new_unit
    if old_unit in _MASS_MG and new_unit in _MASS_MG:
        return round(float(old_value) * _MASS_MG[old_unit], 6) == round(
            float(new_value) * _MASS_MG[new_unit], 6
        )
    return old_unit == new_unit and float(old_value) == float(new_value)


def _number_in(value, text: str) -> bool:
    return re.search(rf"(?<![\d.]){re.escape(str(value))}(?![\d.])", text) is not None


def _effect(name: str, rule: dict, exp: Expectation, old, new) -> str | None:
    """규칙이 엄격해지는지(stricter) 느슨해지는지(looser). 판단할 수 없으면 None."""
    if name == "verdict_if_triggered" and old in VERDICTS and new in VERDICTS:
        return "stricter" if stricter(old, new) else "looser"
    # 기준 값이 있는 조건 유형은 모두 상한이다
    if name != "value" or exp.condition_type not in VALUE_TYPES or None in (old, new):
        return None
    old_unit, new_unit = rule.get("unit"), exp.unit
    if old_unit in _MASS_MG and new_unit in _MASS_MG:
        before, after = float(old) * _MASS_MG[old_unit], float(new) * _MASS_MG[new_unit]
    elif old_unit == new_unit:
        before, after = float(old), float(new)
    else:
        return None
    return "stricter" if after < before else "looser"


def _note_meaning(note: str | None) -> str:
    note = re.sub(r"\b(INN\s*:|Ex\.)[^()]*", "", note or "")
    return re.sub(r"[\s*]+", " ", note).strip().casefold()


def guess_inn(name: str) -> str:
    """목록 표기에서 첫 이름을 소문자로 옮긴다(WHO INN 여부는 사람이 확인)."""
    first = split_names(name)[0] if split_names(name) else name
    first = re.sub(r"\s*\([^()]*\)\s*$", "", first)
    return unicodedata.normalize("NFKC", first).strip().lower()


def rule_slug(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).casefold().translate(_GREEK)
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def _unique_rows(rows: Iterable[dict]) -> list[dict]:
    return list({id(row): row for row in rows}.values())


class _TableComparison:
    """표 출처 하나와 규칙 데이터의 대조."""

    def __init__(self, source: Source, outcome, ruleset: RuleSet, result: Comparison, today: str):
        self.source = source
        self.outcome = outcome
        self.url = outcome.fetched_url or source.url
        self.ruleset = ruleset
        self.result = result
        self.today = today
        self.diff = outcome.row_changes or {}
        self.clean = not outcome.table_problems
        self.by_alias: dict[str, list[dict]] = {}
        for row in outcome.rows:
            for alias in row["aliases"]:
                self.by_alias.setdefault(alias, []).append(row)
        self.covered: set[str] = set()

    # 보고서 항목 -----------------------------------------------------------------
    def review(self, reason: str, note: str, rule: dict | None = None, rows=(), **extra) -> None:
        self.result.needs_review.append(
            {
                "type": "UNCLEAR",
                "reason": reason,
                "source_id": self.source.id,
                "source_url": self.url,
                "rule_id": rule["rule_id"] if rule else None,
                "note": note,
                "source_rows": [public(row) for row in rows],
                **extra,
            }
        )

    def change(self, item: dict, quote: str, value=None) -> None:
        checks = {"table_read_cleanly": self.clean}
        if value is not None:
            checks["number_in_quote"] = _number_in(value, quote)
        item = {
            **item,
            "source_id": self.source.id,
            "source_url": self.url,
            "source_edition": self.outcome.edition,
            "source_quote": quote,
            "checks": checks,
        }
        if all(checks.values()):
            self.result.changes.append(item)
        else:
            self.review("CHECK_FAILED", "코드 검사를 통과하지 못한 변경", change=item)

    # 대조 -----------------------------------------------------------------------
    def run(self) -> None:
        for rule in self.ruleset.rules:
            if cites(rule, self.source):
                self.check_rule(rule)
        self.propose_new_rows()
        all_terms = self.all_terms()
        self.result.coverage.append(
            {
                "source_id": self.source.id,
                "rows": len(self.outcome.rows),
                "rows_with_rules": sum(
                    1 for row in self.outcome.rows if set(row["aliases"]) & all_terms
                ),
            }
        )

    def all_terms(self) -> set[str]:
        return {
            term
            for rule in self.ruleset.rules
            for term in self.ruleset.terms(rule["ingredient_inn"])
        }

    def check_rule(self, rule: dict) -> None:
        names = self.ruleset.names
        if names is not None and rule["ingredient_inn"] not in ("*", *names.inns):
            self.review(
                "INN_NOT_IN_TABLE",
                f"규칙의 성분 INN {rule['ingredient_inn']!r}가 성분 표기 표에 없어 표의 표기와 "
                "맞출 수 없다. reference/regulation/international/ingredient-names.json에 더한다",
                rule,
            )
            return
        terms = set(self.ruleset.terms(rule["ingredient_inn"]))
        matches = _unique_rows(row for term in terms for row in self.by_alias.get(term, []))
        if len(matches) > 1:
            self.covered.update(row["key"] for row in matches)
            self.review(
                "MULTIPLE_ROWS",
                "규칙의 성분이 표의 여러 행에 해당한다(행이 나뉨). 규칙을 나눠야 하는지 확인",
                rule,
                matches,
            )
            return
        if not matches:
            self.missing(rule, terms)
            return
        row = matches[0]
        self.covered.add(row["key"])
        self.note_changed(rule, row)
        if rule["condition_type"] in SOURCE_ONLY_CONDITIONS:
            # 판단 보류·제한 미발견 규정은 표 행으로 조건을 바꾸자고 하지 않는다(사람이 정한 값)
            return
        expected = expectations(self.source, row)
        if expected is None:
            self.review(
                "UNMAPPED_CATEGORY",
                "표의 분류와 금지 표시만으로는 규칙 조건을 정할 수 없다"
                "(sources.toml의 category_rules)",
                rule,
                [row],
            )
            return
        if not expected:  # 향정신약: 휴대 총량은 수량 표에서 확인한다
            if rule["condition_type"] != "quantity_limit":
                self.review(
                    "CONDITION_FROM_OTHER_TABLE",
                    "향정신약(P) 행이다. 휴대 총량은 수량 표에서 정하므로 규칙 조건을 확인",
                    rule,
                    [row],
                )
            return
        exp = next((e for e in expected if e.condition_type == rule["condition_type"]), expected[0])
        self.update_rule(rule, row, exp)

    def update_rule(self, rule: dict, row: dict, exp: Expectation) -> None:
        updates: list[tuple[str, object, object]] = []
        if rule["condition_type"] != exp.condition_type:
            updates.append(("condition_type", rule["condition_type"], exp.condition_type))
        if exp.value is not None:
            if not _same_amount(rule.get("value"), rule.get("unit"), exp.value, exp.unit):
                if rule.get("value") != exp.value:
                    updates.append(("value", rule.get("value"), exp.value))
                if rule.get("unit") != exp.unit:
                    updates.append(("unit", rule.get("unit"), exp.unit))
        elif rule.get("value") is not None:  # 값이 없는 조건으로 바뀜
            updates += [("value", rule["value"], None), ("unit", rule.get("unit"), None)]
        if rule["verdict_if_triggered"] != exp.verdict:
            updates.append(("verdict_if_triggered", rule["verdict_if_triggered"], exp.verdict))
        for name, old, new in updates:
            self.change(
                {
                    "op": "UPDATE",
                    "rule_id": rule["rule_id"],
                    "field": name,
                    "old": old,
                    "new": new,
                    "effect": _effect(name, rule, exp, old, new),
                    "effective_from": None,
                },
                row["text"],
                value=new if name == "value" else None,
            )

    def note_changed(self, rule: dict, row: dict) -> None:
        """이번 판에서 주석 문구만 바뀐 행(함량 기준 숫자는 그대로)은 의미를 사람이 확인한다.

        다른 이름(INN:, Ex.)이나 각주 표시(*)만 더해진 경우는 뜻이 같으므로 넘어간다.
        """
        for item in self.diff.get("updated", []):
            fields = item["fields"]
            if (
                item["new"] is row
                and "note" in fields
                and "exclusion_max_percent" not in fields
                and _note_meaning(fields["note"]["old"]) != _note_meaning(fields["note"]["new"])
            ):
                self.review(
                    "NOTE_CHANGED",
                    "표의 주석 문구가 바뀌었다. 규칙의 조건이나 새 조건 유형이 필요한지 확인",
                    rule,
                    [row],
                    old_note=fields["note"]["old"],
                    new_note=fields["note"]["new"],
                )

    def missing(self, rule: dict, terms: set[str]) -> None:
        renamed = [
            p for p in self.diff.get("possible_renames", []) if set(p["old"]["aliases"]) & terms
        ]
        if renamed:
            pair = renamed[0]
            self.review(
                "POSSIBLE_RENAME",
                "표에서 이름이 바뀐 것으로 보인다. "
                "성분 별칭을 더하거나 규칙의 성분명을 고칠지 확인",
                rule,
                [pair["old"], pair["new"]],
                similarity=pair["similarity"],
            )
            return
        gone = [row for row in self.diff.get("removed", []) if set(row["aliases"]) & terms]
        if gone:
            self.change(
                {
                    "op": "REMOVE",
                    "rule_id": rule["rule_id"],
                    "reason": "새 판의 표에서 이 성분의 행이 사라졌다",
                    "effective_from": None,
                },
                gone[0]["text"],
            )
            return
        self.review(
            "NOT_IN_SOURCE",
            "규칙의 성분을 표에서 찾지 못했다(성분 별칭이 없거나 규칙의 출처가 다름). "
            f"찾아 본 표기: {', '.join(sorted(terms))}",
            rule,
        )

    def propose_new_rows(self) -> None:
        """이번 판에 새로 생긴 행 중 규칙이 없는 성분은 규칙 추가를 제안한다."""
        new_rows = [
            *self.diff.get("added", []),
            *(row for item in self.diff.get("split", []) for row in item["new"]),
            *(row for item in self.diff.get("merged", []) for row in item["new"]),
        ]
        all_terms = self.all_terms()
        existing_ids = {rule["rule_id"] for rule in self.ruleset.rules}
        for row in _unique_rows(new_rows):
            if row["key"] in self.covered or set(row["aliases"]) & all_terms:
                continue
            expected = expectations(self.source, row)
            if not expected:
                note = (
                    "새로 추가된 향정신약(P)이다. 수량 표에 없으면 규칙 조건을 정할 수 없다"
                    if expected == []
                    else "새로 추가된 행의 분류·금지 표시로 규칙 조건을 정할 수 없다"
                )
                self.review("NEW_ROW_UNMAPPED", note, rows=[row])
                continue
            inn = guess_inn(row["name"])
            if self.ruleset.names is not None:
                known = self.ruleset.names.inns_of(row["aliases"])
                if not known:
                    self.review(
                        "NOTATION_NOT_IN_TABLE",
                        "새로 추가된 행의 성분 표기가 성분 표기 표에 없다. INN을 확인해 표에 "
                        f"더한 뒤 규칙을 추가한다(표기: {', '.join(row['aliases'])})",
                        rows=[row],
                    )
                    continue
                if len(known) > 1:
                    self.review(
                        "NOTATION_AMBIGUOUS",
                        "새로 추가된 행의 표기가 서로 다른 INN 여러 개에 이어진다. 어느 INN인지 "
                        f"확인해 표를 고친 뒤 규칙을 추가한다(INN: {', '.join(known)}, "
                        f"표기: {', '.join(row['aliases'])})",
                        rows=[row],
                    )
                    continue
                inn = known[0]
            for exp in expected:
                suffix = RULE_SUFFIX[exp.condition_type]
                rule_id = f"{self.source.country}-IMPORT-{rule_slug(inn)}-{suffix}"
                if rule_id in existing_ids:
                    self.review(
                        "RULE_ID_TAKEN", f"제안할 rule_id가 이미 있다: {rule_id}", rows=[row]
                    )
                    continue
                self.change(
                    {
                        "op": "ADD",
                        "rule": {
                            "rule_id": rule_id,
                            "country": self.source.country,
                            "direction": "IMPORT",
                            "ingredient_inn": inn,
                            "condition_type": exp.condition_type,
                            "value": exp.value,
                            "unit": exp.unit,
                            "product_form": None,
                            "verdict_if_triggered": exp.verdict,
                            "effective_from": None,
                            "effective_until": None,
                            "source_id": self.source.id,
                            "source_url": self.url,
                            "source_quote": row["text"],
                            "checked_at": self.today,
                        },
                        "note": "ingredient_inn은 목록 표기를 옮긴 것이라 WHO INN 확인이 필요하다. "
                        "effective_from은 목록에 없어 비워 둔다",
                    },
                    row["text"],
                    value=exp.value,
                )


def compare(outcomes, sources: dict[str, Source], ruleset: RuleSet, checked_at: str) -> Comparison:
    """표 출처마다 행과 규칙을 대조한다. 행을 읽지 못한 출처는 건너뛴다(source_alerts에 있음)."""
    result = Comparison()
    for outcome in outcomes:
        source = sources.get(outcome.source_id)
        if source is None or source.table is None or outcome.rows is None:
            continue
        _TableComparison(source, outcome, ruleset, result, checked_at[:10]).run()
    return result
