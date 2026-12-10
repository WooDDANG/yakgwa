"""일본 원문 변경을 표준 로직 유형 단위의 처리 갈래로 나눈다(#462, 설계 기록 ADR-0017).

점검 결과의 변경 하나가 기준 커밋의 어느 규정(규칙)에 닿는지 찾고, 그 규칙이 속한 표준 로직 유형과
엔진 적용 계획, 묶인 결정으로 갈래를 정한다. 갈래는 셋이다.

- `DATA`: 정책 원본 데이터만 고치면 된다(기존 Delta v2 변환·승인 판정 경로를 탄다).
- `CODE`: 엔진 적용 계획이 새 처리기(`new_handler`)나 분류 단계(`classify_stage`)라 데이터 수정이
  아니라 코드 수정이다. 하네스는 대상 코드를 쓰지 않으므로 사람 확인 필요로 끝난다.
- `HUMAN`: 자동으로 고치지 않고 사람 확인으로 넘긴다.
  - 해석에 기댄 결정(`decisions.is_interpretation`=1)에 묶인 규칙의 변경(숫자 상한만 바뀐 것은 뺀다)
  - 설계에 엔진 적용 계획이 없는(`out_of_scope`·`deferred_*`·`not_a_rule`) 표준 로직 유형
  - 표준 로직 유형을 알 수 없는 규칙
  - 인용 검증을 통과한 근거가 하나도 없는 규칙

숫자 상한만 바뀐 경우(UPDATE, 값만, 규칙 유형이 기준 값을 가진 것)는 법령이나 고시의 숫자를 그대로
옮기는 일이라 해석이 걸린 부분(환산·분모·병행 적용)이 바뀌지 않는다. 그래서 해석 결정에 묶여 있어도
데이터 수정안으로 만들되, 묶인 결정을 수정안에 적어 검토자가 확인하게 한다. 같은 이유로 엔진 적용
계획이 새 처리기·분류 단계여도 이미 엔진이 가진 규칙 유형의 숫자 상한 변경은 데이터 수정이다.

인용 검증에 실패한 근거(`quoteVerification.verified`가 false)는 규칙과 원문 변경을 잇는 근거와
수정안의 근거 인용 어디에도 쓰지 않는다(`rejected`에만 남긴다).

설계 기록(`data/policies/jp-reference/`)이 없는 기준 커밋이거나 일본 규정이 아닌 변경은 이 계획이
다루지 않는다(None). 그때는 기존 경로가 그대로 처리한다.

분류 모델이 고른 표준 로직 유형(`ai_logic_type`)이 있으면 그 유형의 engine_plan도 본다.
갈래는 대응표와 AI 선택 중 더 엄격한 쪽(DATA < CODE < HUMAN)이다. 느슨해지지는 않는다. 선택이
없으면(모델 없음·실패·목록 밖) 대응표만 쓴다. 대응표에 이어지지 않는 일본 항목도 AI가 고른 유형이
데이터 수정이 아니면 계획을 만들어 갈래를 올린다.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping
from dataclasses import asdict, dataclass, field

from checker.capabilities import Capabilities
from checker.normalize import squash
from checker.policy_source import interpretation_bound_rules

DATA = "DATA"
CODE = "CODE"
HUMAN = "HUMAN"

JP_REFERENCE = "data/policies/jp-reference/"
REQUIRED_TABLES = (
    "curated_rules",
    "canonical_logic_types",
    "decisions",
    "curated_rule_decisions",
)
_REGULATION = re.compile(r"^data/policies/regulations/([^/]+)/([^/]+)\.json$")
_CURATED_RULE = re.compile(r"확정 규칙 (\S+)")
# 기준 값(상한)을 가진 규칙 유형. 값만 바뀌는 변경은 구조를 바꾸지 않는다
LIMIT_TYPES = ("days_supply_limit", "concentration_limit", "quantity_limit", "count_limit")
_DATA_PLANS = ("existing", "existing_extend")
MAX_CITATIONS = 3
_STRICTNESS = {DATA: 0, CODE: 1, HUMAN: 2}


@dataclass
class Citation:
    """규칙의 근거 하나: 출처 ID, 파일, 줄, 인용(인용 검증을 통과한 것만)."""

    regulation_id: str
    source_id: str
    locator: str
    quote: str
    file: str | None = None
    line_start: int | None = None
    line_end: int | None = None
    grade: str | None = None


@dataclass
class LogicPlan:
    """점검 결과 항목 하나의 표준 로직 유형 단위 처리 계획."""

    item: str  # check_result/changes/<순번> 또는 check_result/needs_review/<순번>
    branch: str  # DATA · CODE · HUMAN
    regulation_ids: list[str] = field(default_factory=list)
    groups: list[str] = field(default_factory=list)  # 규정이 쓰는 성분군(성분군 수정안과 잇는다)
    rule_ids: list[str] = field(default_factory=list)  # 규칙 DB의 확정 규칙 ID
    logic_types: list[str] = field(default_factory=list)  # 표준 로직 유형(canonical_id)
    engine_plans: list[str] = field(default_factory=list)
    decisions: list[str] = field(default_factory=list)  # 묶인 해석 결정
    citations: list[Citation] = field(default_factory=list)
    rejected: list[dict] = field(default_factory=list)  # 인용 검증에 실패해 쓰지 않은 근거
    reasons: list[str] = field(default_factory=list)
    source_id: str | None = None  # 바뀐 원문의 출처(지금 BE 출처 ID)
    delta_ids: list[str] = field(default_factory=list)  # 이 계획으로 만든 Delta(실행이 채운다)
    ai_logic_type: str | None = None  # 분류 모델이 고른 표준 로직 유형

    def as_dict(self) -> dict:
        return asdict(self)


def branch_of_plan(engine_plan: str) -> str:
    """엔진 적용 계획 하나가 가리키는 갈래."""
    if engine_plan in _DATA_PLANS:
        return DATA
    if "new_handler" in engine_plan or "classify_stage" in engine_plan:
        return CODE
    return HUMAN  # out_of_scope · deferred_* · not_a_rule · 알 수 없는 값


def _rows(files: Mapping[str, bytes | None], name: str) -> list[dict] | None:
    content = files.get(f"{JP_REFERENCE}{name}.json")
    if content is None:
        return None
    rows = json.loads(content).get("rows")
    return rows if isinstance(rows, list) else None


def _text(item: dict) -> str:
    """점검 결과 항목에서 바뀐 원문 글을 모은다(인용 겹침 검사용)."""
    parts = [str(item.get("source_quote") or "")]
    for hunk in item.get("hunks") or []:
        parts += [*hunk.get("removed", []), *hunk.get("added", [])]
    change = item.get("change") or {}
    parts += [*change.get("removed", []), *change.get("added", [])]
    parts += [str(row.get("text", "")) for row in item.get("source_rows") or []]
    return "\n".join(part for part in parts if part)


class LogicPlanner:
    """기준 커밋의 정책 원본 사본(저장소 기준 경로 → 내용)으로 점검 결과 항목의 갈래를 정한다."""

    def __init__(
        self,
        base: Mapping[str, bytes | None],
        current_id: Callable[[str], str] | None = None,
    ) -> None:
        self._current_id = current_id or _default_current_id
        tables = {name: _rows(base, name) for name in REQUIRED_TABLES}
        self.enabled = all(rows is not None for rows in tables.values())
        self.regulations: dict[str, tuple[str, dict]] = {}
        for path, content in sorted(base.items()):
            match = _REGULATION.match(path)
            if match and content is not None:
                self.regulations[match[2]] = (match[1], json.loads(content))
        self.capabilities = Capabilities.from_files(base) if self.enabled else None
        if not self.enabled:
            return
        self.curated = {row["rule_id"]: row for row in tables["curated_rules"] or []}
        self.logic = {row["canonical_id"]: row for row in tables["canonical_logic_types"] or []}
        self.bound = interpretation_bound_rules({name: rows or [] for name, rows in tables.items()})

    # 항목 ---------------------------------------------------------------------------
    def plan(self, report: dict) -> dict[str, LogicPlan]:
        """changes·needs_review 항목마다 계획을 만든다(일본 규정과 이어지지 않는 항목은 뺀다)."""
        plans: dict[str, LogicPlan] = {}
        if not self.enabled:
            return plans
        for index, change in enumerate(report.get("changes") or []):
            item_id = f"check_result/changes/{index}"
            made = self._plan_change(item_id, change)
            if made is not None:
                plans[item_id] = made
        for index, review in enumerate(report.get("needs_review") or []):
            item_id = f"check_result/needs_review/{index}"
            made = self._plan_review(item_id, review)
            if made is not None:
                plans[item_id] = made
        return plans

    def _plan_change(self, item_id: str, change: dict) -> LogicPlan | None:
        op = change.get("op")
        rule = change.get("rule") or {}
        source = self._source(change)
        if op in ("UPDATE", "REMOVE"):
            regulation_id = str(change.get("rule_id") or "").partition(":")[0]
            regulations = [regulation_id] if self._is_jp(regulation_id) else []
        else:
            regulations = self._candidates(rule, source)
        numeric = op == "UPDATE" and change.get("field") == "value"
        if not regulations:
            jp = rule.get("country") == "JP" or self._jp_source(source)
            return self._unmapped(item_id, change, source, numeric) if jp else None
        return self._build(
            item_id, regulations, source, _text(change), change, numeric_update=numeric
        )

    def _plan_review(self, item_id: str, review: dict) -> LogicPlan | None:
        source = self._source(review)
        regulation_id = str(review.get("rule_id") or "").partition(":")[0]
        if self._is_jp(regulation_id):
            regulations = [regulation_id]
        else:
            regulations = self._by_text(source, _text(review))
        if not regulations:
            if not self._jp_source(source):
                return None
            return self._unmapped(item_id, review, source, False)
        return self._build(
            item_id, regulations, source, _text(review), review, numeric_update=False
        )

    # AI가 고른 유형 ------------------------------------------------------------------
    def _choice(self, item: dict) -> dict | None:
        """항목의 AI 선택. 기준 커밋의 목록에 없는 ID는 버린다. id가 None이면 "없음"이다."""
        raw = item.get("ai_logic_type")
        if not self.enabled or not isinstance(raw, dict):
            return None
        chosen = raw.get("id")
        if chosen is not None and (not isinstance(chosen, str) or chosen not in self.logic):
            return None
        return {"id": chosen, "reason": raw.get("reason") or None}

    def describe(self, item: dict, plan: LogicPlan | None) -> dict | None:
        """변경 보고서에 싣는 로직 유형: AI 선택, 없으면 대응표. 둘 다 없으면 None."""
        mapped = plan.logic_types if plan else []
        choice = self._choice(item)
        if choice is None and not mapped:
            return None
        chosen = choice["id"] if choice else mapped[0]
        return {
            **self._named(chosen),
            "reason": choice["reason"] if choice else None,
            "chosen_by": "AI" if choice else "MAPPING",
            "mapped": [self._named(canonical) for canonical in mapped],
            "mismatch": bool(choice and mapped and chosen not in mapped),
        }

    def _named(self, canonical: str | None) -> dict:
        row = self.logic.get(canonical, {}) if self.enabled else {}
        return {"id": canonical, "name_ko": row.get("name_ko")}

    def _jp_source(self, source: str | None) -> bool:
        return source is not None and any(
            country == "JP" and self._cited(document, source)
            for country, document in self.regulations.values()
        )

    def _stricter(
        self, branch: str, reasons: list[str], choice: dict | None, limit_update: bool
    ) -> tuple[str, list[str]]:
        """AI가 고른 유형의 engine_plan이 더 엄격하면 그 갈래로 올린다."""
        if choice is None or choice["id"] is None:
            return branch, reasons
        row = self.logic[choice["id"]]
        engine_plan = str(row.get("engine_plan") or "")
        by_ai = branch_of_plan(engine_plan)
        if by_ai == CODE and limit_update:
            by_ai = DATA
        if _STRICTNESS[by_ai] <= _STRICTNESS[branch]:
            return branch, reasons
        how = "새 처리기·분류 단계라 코드 수정이다" if by_ai == CODE else "데이터 수정이 아니다"
        reason = f"AI가 고른 로직 유형({row.get('name_ko')})은 {how}"
        return by_ai, [reason, *reasons]

    def _unmapped(
        self, item_id: str, item: dict, source: str | None, limit_update: bool
    ) -> LogicPlan | None:
        """대응표에 이어지지 않는 항목: AI 선택이 갈래를 올릴 때만 계획을 만든다."""
        choice = self._choice(item)
        branch, reasons = self._stricter(DATA, [], choice, limit_update)
        if branch == DATA:
            return None
        return LogicPlan(
            item_id, branch, reasons=reasons, source_id=source, ai_logic_type=choice["id"]
        )

    # 규정 찾기 ----------------------------------------------------------------------
    def _is_jp(self, regulation_id: str) -> bool:
        found = self.regulations.get(regulation_id)
        return found is not None and self._has_design(found[1])

    def _has_design(self, document: dict) -> bool:
        """규칙 DB의 확정 규칙에서 온 규정인가(근거 위치에 확정 규칙 ID가 있다)."""
        return any(
            _CURATED_RULE.search(str(e.get("locator") or ""))
            for e in document.get("evidence") or []
        )

    def _source(self, item: dict) -> str | None:
        source = item.get("source_id") or (item.get("rule") or {}).get("source_id")
        return self._current_id(source) if source else None

    def _cited(self, document: dict, source: str | None) -> bool:
        return any(e.get("sourceId") == source for e in document.get("evidence") or [])

    def _candidates(self, rule: dict, source: str | None) -> list[str]:
        """새 규칙(ADD)이 들어갈 규정: 같은 나라·규칙 유형이고 같은 출처를 근거로 하는 규정."""
        found = []
        for regulation_id, (country, document) in self.regulations.items():
            if (
                country == rule.get("country")
                and document.get("ruleType") == rule.get("condition_type")
                and self._has_design(document)
                and self._cited(document, source)
            ):
                found.append(regulation_id)
        return found

    def _by_text(self, source: str | None, text: str) -> list[str]:
        """규칙을 짚지 않은 바뀐 본문: 그 출처를 근거로 하고 인용이 바뀐 글과 겹치는 규정."""
        changed = squash(text)
        if not changed or source is None:
            return []
        found = []
        for regulation_id, (_, document) in self.regulations.items():
            if not self._has_design(document):
                continue
            for item in document.get("evidence") or []:
                quote = squash(str(item.get("quote") or ""))
                if item.get("sourceId") == source and quote and _overlaps(quote, changed):
                    found.append(regulation_id)
                    break
        return found

    # 계획 -------------------------------------------------------------------------
    def _build(
        self,
        item_id: str,
        regulations: list[str],
        source: str | None,
        text: str,
        item: dict,
        *,
        numeric_update: bool,
    ) -> LogicPlan:
        plan = LogicPlan(item_id, DATA, regulation_ids=sorted(set(regulations)), source_id=source)
        changed = squash(text)
        rule_types = set()
        for regulation_id in plan.regulation_ids:
            _, document = self.regulations[regulation_id]
            rule_types.add(document.get("ruleType"))
            group = (document.get("target") or {}).get("ingredientGroup")
            if isinstance(group, str) and group not in plan.groups:
                plan.groups.append(group)
            self._collect(plan, regulation_id, document, source, changed)
        plan.citations = _pick(plan.citations)
        for rule_id in plan.rule_ids:
            plan.decisions += [d for d in self.bound.get(rule_id, []) if d not in plan.decisions]
        plan.decisions.sort()
        engine_known = rule_types <= set(self.capabilities.rule_types if self.capabilities else ())
        limit_update = numeric_update and rule_types <= set(LIMIT_TYPES) and engine_known
        choice = self._choice(item)
        plan.ai_logic_type = choice["id"] if choice else None
        branch, reasons = self._decide(plan, limit_update)
        plan.branch, plan.reasons = self._stricter(branch, reasons, choice, limit_update)
        return plan

    def _collect(
        self, plan: LogicPlan, regulation_id: str, document: dict, source: str | None, changed: str
    ) -> None:
        for item in document.get("evidence") or []:
            match = _CURATED_RULE.search(str(item.get("locator") or ""))
            if match and match[1] in self.curated and match[1] not in plan.rule_ids:
                plan.rule_ids.append(match[1])
                canonical = self.curated[match[1]].get("canonical_id")
                if canonical and canonical not in plan.logic_types:
                    plan.logic_types.append(canonical)
            quote = item.get("quote")
            if not quote:
                continue
            verification = item.get("quoteVerification") or {}
            if verification.get("verified") is False:  # 인용 검증 실패: 근거로 쓰지 않는다
                plan.rejected.append(
                    {
                        "regulation_id": regulation_id,
                        "source_id": item.get("sourceId"),
                        "locator": item.get("locator"),
                    }
                )
                continue
            if verification.get("verified") is not True:
                continue  # 검증 결과가 없는 인용은 검증을 통과한 근거가 아니다
            where = item.get("quoteLocation") or {}
            plan.citations.append(
                Citation(
                    regulation_id=regulation_id,
                    source_id=str(item.get("sourceId")),
                    locator=str(where.get("locator") or item.get("locator") or ""),
                    quote=str(quote),
                    file=where.get("file"),
                    line_start=where.get("lineStart"),
                    line_end=where.get("lineEnd"),
                    grade=item.get("grade"),
                )
            )
        plan.citations.sort(key=lambda c: _rank(c, source, changed))

    def _decide(self, plan: LogicPlan, limit_update: bool) -> tuple[str, list[str]]:
        reasons: list[str] = []
        plans = []
        for canonical in plan.logic_types:
            engine_plan = str(self.logic.get(canonical, {}).get("engine_plan") or "")
            plans.append(engine_plan)
        plan.engine_plans = plans
        if plan.rejected:
            where = ", ".join(f"{r['source_id']}({r['locator']})" for r in plan.rejected[:5])
            reasons.append(f"인용 검증에 실패한 근거는 수정안의 근거로 쓰지 않는다: {where}")
        if not plan.citations:
            reasons.append("인용 검증을 통과한 근거가 없어 원문 변경을 규칙에 연결할 수 없다")
            return HUMAN, reasons
        if not plan.logic_types:
            reasons.append("규칙의 표준 로직 유형을 알 수 없다")
            return HUMAN, reasons
        if plan.decisions and not limit_update:
            reasons.append(
                f"해석에 기댄 결정({', '.join(plan.decisions)})에 묶인 규칙이라 자동으로 "
                "고치지 않고 사람이 확인한다"
            )
            return HUMAN, reasons
        branches = {branch_of_plan(engine_plan) for engine_plan in plans}
        if HUMAN in branches:
            names = ", ".join(sorted(set(plans)))
            reasons.append(f"표준 로직 유형의 엔진 적용 계획({names})이 데이터 수정이 아니다")
            return HUMAN, reasons
        if CODE in branches and not limit_update:
            names = ", ".join(sorted(set(plans)))
            reasons.append(
                f"엔진 적용 계획({names})이 새 처리기·분류 단계라 데이터 수정이 아니라 "
                "코드 수정이다"
            )
            return CODE, reasons
        if plan.decisions:
            decisions = ", ".join(plan.decisions)
            reasons.append(
                f"숫자 상한만 바뀌어 해석은 그대로다. 묶인 결정({decisions})은 검토자가 확인한다"
            )
        return DATA, reasons


def _default_current_id(source_id: str) -> str:
    from checker.source_directory import default_directory

    return default_directory().current_id(source_id)


def _overlaps(quote: str, changed: str) -> bool:
    """인용과 바뀐 글이 겹치는가(한쪽이 다른 쪽을 품거나, 바뀐 줄 하나가 인용에 들어 있다)."""
    return (
        quote in changed
        or changed in quote
        or any(len(part) >= 8 and part in quote for part in changed.split("\n"))
    )


def _rank(citation: Citation, source: str | None, changed: str) -> tuple[int, int]:
    overlapping = bool(changed) and _overlaps(squash(citation.quote), changed)
    return (0 if overlapping else 1 if citation.source_id == source else 2, 0)


def _pick(citations: list[Citation]) -> list[Citation]:
    """수정안에 싣는 근거 인용: 바뀐 원문과 겹치거나 같은 출처의 것을 먼저, 규정마다 최대 3개."""
    kept: list[Citation] = []
    counts: dict[str, int] = {}
    for citation in citations:
        if counts.get(citation.regulation_id, 0) < MAX_CITATIONS:
            counts[citation.regulation_id] = counts.get(citation.regulation_id, 0) + 1
            kept.append(citation)
    return kept
