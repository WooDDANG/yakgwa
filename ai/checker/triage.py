"""바뀐 문단을 LLM으로 분류하고, 답을 코드로 검사해 보고서 항목으로 바꾼다.

제안서 5장의 5단계(문단)와 6단계(검증)다. 바뀐 곳이 있는 출처 페이지마다 한 번만 부른다.
바뀐 구간이 많으면 8곳씩 나눠 부르고, 그래도 답이 잘리면(추론이 max_tokens를 넘음) 그 묶음을
반으로 나눠 다시 부른다(ask_in_halves).
- 입력: 바뀐 본문 구간(TEXT_CHANGED)과 표 주석 변경(NOTE_CHANGED)
- 모델 답: 구간마다 종류(새 규칙·값 변경·규칙 삭제·문구만·규칙 아님), 조건 유형, 값, 원문 인용
- 코드 검사: 인용이 원문에 그대로 있는지, 값이 인용 안에 있는지, 값·날짜 형식
- 결과: 기존 규칙의 값만 바뀐 것과 성분이 정해진 새 규칙은 changes, 나머지 규칙 변경은
  needs_review, '문구만'·'규칙 아님'은 llm_dismissed. 단, 기간·함량 같은 숫자나 금지·허가
  표현·규제 대상 이름(규칙 성분명 포함)이 바뀐 구간은 모델이 무엇이라 하든 사람에게 보낸다.
- 성분이 정해지지 않은 기준 값 변경(목적지 분류, 성분군 등)은 모델 답의 이전 값을 규칙 단위로 옮겨,
  바뀐 줄을 근거(인용·위치 글)로 들고 그 값을 가진 규정에 맞춘다(예: 영문 개인 수입 안내의
  "Up to 2 month supply" → 며칠분 규정의 maxDays 60). 그런 규정이 여럿이면 모두 바꾼다(같은 문장을
  근거로 한 규정들이다). 변경은 규정 전체의 변경(rule_id `<규정 ID>:*`)이다. 바뀐 줄을 근거로 든
  규정이 없으면 값이 같아도 사람에게 보낸다.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from functools import partial

from checker.capabilities import NOT_IN_ENGINE, Capabilities
from checker.compare import cites
from checker.config import Source
from checker.rules import RuleSet
from checker.triage_models import (
    CONDITION_HINTS,
    COUNTRY_NAMES,
    DAYS_OF,
    DISMISS_KINDS,
    FIELDS,
    MAX_ANSWER_TOKENS,
    MAX_CHANGES_PER_CALL,
    MAX_PROMPT_CHARS,
    MAX_PROMPT_RULES,
    MAX_SPLITS,
    MIN_QUOTE_CHARS,
    NO_LOGIC_TYPE,
    NOT_IN_ENGINE_HINT,
    RESPONSE_SCHEMA,
    RULE_KINDS,
    SCHEMA_NAME,
    SHORT_ANSWER_TOKENS,
    Item,
    Piece,
    PromptTooLong,
    TriageResult,
    back_to_people,
    build_items,
)
from checker.triage_prompt import (
    ask_in_halves,
    build_messages,
    condition_lines,
    system_prompt,
)
from checker.triage_prompt import (
    prompt_too_long as _prompt_too_long,
)
from checker.triage_router import _SourceTriage
from checker.triage_verify import (
    _RULE_TERMS,
    _in_unit,
    _number,
    _period_relation,
    condition_of,
    contradicts_itself,
    normalise_finding,
    rule_terms,
    unit_numbers,
    verify,
)
from llm.client import BudgetExhausted, LlmAnswer, LlmClient, LlmError

__all__ = [
    "CONDITION_HINTS",
    "COUNTRY_NAMES",
    "DAYS_OF",
    "DISMISS_KINDS",
    "FIELDS",
    "MAX_CHANGES_PER_CALL",
    "MAX_PROMPT_CHARS",
    "MAX_PROMPT_RULES",
    "MAX_SPLITS",
    "MIN_QUOTE_CHARS",
    "NOT_IN_ENGINE_HINT",
    "RESPONSE_SCHEMA",
    "RULE_KINDS",
    "SCHEMA_NAME",
    "Item",
    "Piece",
    "PromptTooLong",
    "TriageResult",
    "_RULE_TERMS",
    "_SourceTriage",
    "_in_unit",
    "_number",
    "_period_relation",
    "apply_answer",
    "ask_in_halves",
    "back_to_people",
    "build_items",
    "build_messages",
    "condition_lines",
    "condition_of",
    "contradicts_itself",
    "normalise_finding",
    "prompt_too_long",
    "rule_terms",
    "system_prompt",
    "triage",
    "unit_numbers",
    "verify",
]


def prompt_too_long(
    source: Source,
    url: str,
    rules: list[dict],
    items: list[Item],
    *,
    capabilities: Capabilities | None = None,
    logic_types: list[dict] | None = None,
) -> bool:
    return _prompt_too_long(
        source,
        url,
        rules,
        items,
        capabilities=capabilities,
        max_chars=MAX_PROMPT_CHARS,
        logic_types=logic_types,
    )


def apply_answer(
    source: Source,
    url: str,
    items: list[Item],
    answer: LlmAnswer,
    ruleset: RuleSet | None = None,
    checked_at: str = "",
) -> TriageResult:
    """이미 받은 모델 답(예: 기록해 둔 실제 답)을 검사·분류한다. 평가와 시험에 쓴다."""
    result = TriageResult()
    _SourceTriage(source, url, items, answer, ruleset or RuleSet(), result, checked_at[:10]).run()
    return result


def _ask_model(
    client: LlmClient,
    source,
    url,
    rules,
    batch,
    _label,
    *,
    capabilities: Capabilities | None = None,
    logic_types: list[dict] | None = None,
    max_tokens: int = MAX_ANSWER_TOKENS,
) -> LlmAnswer:
    messages = build_messages(source, url, batch, rules, capabilities, logic_types)
    schema = deepcopy(RESPONSE_SCHEMA)
    row = schema["properties"]["items"]["items"]
    if capabilities is not None:
        row["properties"]["condition_type"]["enum"] = [
            *capabilities.rule_types,
            NOT_IN_ENGINE,
            "NONE",
        ]
    if logic_types:
        ids = [logic_type["canonical_id"] for logic_type in logic_types]
        row["properties"]["logic_type"] = {"type": "string", "enum": [*ids, NO_LOGIC_TYPE]}
        row["properties"]["logic_type_reason"] = {"type": "string"}
        row["required"] += ["logic_type", "logic_type_reason"]
    return client.complete_json(messages, SCHEMA_NAME, schema, max_tokens=max_tokens)


def _why(error: LlmError) -> str:
    if isinstance(error, (BudgetExhausted, PromptTooLong)):
        return str(error)
    return f"LLM 호출 실패: {error}"


def _select_prompt_rules(
    ruleset: RuleSet, source: Source, items: list[Item]
) -> tuple[list[dict], str | None]:
    rules = [rule for rule in ruleset.rules if cites(rule, source)]
    if ruleset.format == "policy-source":
        cited_ids = {rule["rule_id"] for rule in rules}
        comparison_rules = [
            (rule, ruleset.terms(rule["ingredient_inn"]))
            for rule in ruleset.import_rules(source.country)
            if rule["rule_id"] not in cited_ids
        ]
        changed_lines = [line for item in items for line in (*item.added, *item.removed)]
        mentioned = rule_terms(
            changed_lines, frozenset(key for _, keys in comparison_rules for key in keys if key)
        )
        candidates = [
            rule
            for rule, keys in comparison_rules
            if rule["ingredient_inn"] == "*" or mentioned.intersection(keys)
        ]
        rules = candidates + rules
    else:
        candidates = []
    related = {item.rule_id for item in items if item.rule_id}
    if related:
        rules = [rule for rule in rules if rule["rule_id"] in related] + [
            rule for rule in rules if rule["rule_id"] not in related
        ]
    if ruleset.format == "policy-source":
        distinct: dict[str, dict] = {}
        for rule in rules:
            identity = rule.get("regulation_id") or rule["rule_id"]
            distinct.setdefault(identity, rule)
        rules = list(distinct.values())
    # 새로 더한 비교 후보가 프롬프트에 못 들어갈 때만 불완전한 비교로 표시한다. 이 출처를
    # 인용하는 규칙은 후보 뒤에 붙고 예전처럼 한도까지만 보인다(인용 규칙이 많은 출처의
    # 모든 변경이 사람 확인으로 가지 않게 한다).
    incomplete_policy = None
    if ruleset.format == "policy-source" and len(candidates) > MAX_PROMPT_RULES:
        omitted = sorted(
            {rule.get("regulation_id") or rule["rule_id"] for rule in candidates[MAX_PROMPT_RULES:]}
        )
        incomplete_policy = (
            f"비교 후보 {len(candidates)}건을 모두 제시할 수 없어 사람 확인이 필요하다. "
            f"누락 후보: {', '.join(omitted)}"
        )
    return rules, incomplete_policy


def _stop_at_limit(ask, stop: list[BudgetExhausted]):
    """한도(하루·비용)에 닿은 뒤에는 모델을 부르지 않고 그 오류를 그대로 던진다."""

    def call(*args, **kwargs):
        if stop:
            raise stop[0]
        try:
            return ask(*args, **kwargs)
        except BudgetExhausted as exc:
            stop.append(exc)
            raise

    return call


def triage(
    outcomes,
    comparison,
    ruleset: RuleSet | None,
    sources: dict[str, Source],
    client: LlmClient | None,
    checked_at: str,
    disabled_reason: str = "LLM 키가 없어 LLM 단계를 건너뜀",
    *,
    capabilities: Capabilities | None = None,
    logic_types: list[dict] | None = None,
) -> TriageResult:
    """바뀐 곳이 있는 출처마다 모델을 한 번 부른다(구간이 많으면 MAX_CHANGES_PER_CALL씩 나눠서).

    서로 다른 묶음은 함께 부른다(동시 수는 client.concurrency, 곧 AI_CALL_CONCURRENCY). 결과는
    입력 순서대로 합치고, 한도에 닿으면 아직 보내지 않은 묶음은 부르지 않는다.

    답이 잘린 묶음은 반으로 나눠 다시 부르고, 더 나눌 수 없으면 로직 유형 질문을 빼고 한 번 더
    부른다(ask_in_halves). client가 None이면 모두 건너뛴다.
    부르지 못한 묶음의 구간은 사람에게 보낸다.
    """
    result = TriageResult()
    ruleset = ruleset or RuleSet()
    stop: list[BudgetExhausted] = []  # 한도에 닿으면 아직 보내지 않은 묶음은 부르지 않는다
    jobs = []  # (출처, 주소, 후보 규칙 점검 결과, 구간들, 구간마다의 모델 호출)
    with ThreadPoolExecutor(max_workers=getattr(client, "concurrency", 1)) as pool:
        for outcome in outcomes:
            source = sources.get(outcome.source_id)
            items = build_items(outcome, comparison) if source else []
            if not items:
                continue
            url = outcome.fetched_url or source.url
            if client is None:
                jobs.append((source, url, items, disabled_reason, None, []))
                continue
            rules, incomplete_policy = _select_prompt_rules(ruleset, source, items)
            extra = {"capabilities": capabilities, "logic_types": logic_types}
            ask = _stop_at_limit(partial(_ask_model, client, source, url, rules, **extra), stop)
            # 잘린 답을 더 나눌 수 없으면 로직 유형 질문을 빼고 한 번 더 묻는다. 그 질문을 빼면 답이
            # 짧아지고(가상 변경 21건 짝 비교에서 전체 1.8배 차이) 유형은 대응표가 정한다
            short = _stop_at_limit(
                partial(
                    _ask_model,
                    client,
                    source,
                    url,
                    rules,
                    capabilities=capabilities,
                    max_tokens=SHORT_ANSWER_TOKENS,
                ),
                stop,
            )
            too_long = partial(prompt_too_long, source, url, rules, **extra)
            # 구간 묶음끼리는 서로 입력이 독립이라 함께 부른다. 한 묶음 안의 다시 묻기는 순서대로다
            futures = [
                pool.submit(
                    ask_in_halves,
                    items[start : start + MAX_CHANGES_PER_CALL],
                    ask,
                    too_long,
                    ask_short=short if logic_types else None,
                )
                for start in range(0, len(items), MAX_CHANGES_PER_CALL)
            ]
            jobs.append((source, url, items, incomplete_policy, rules, futures))

        # 결과는 입력 순서대로 합친다
        budget_note: str | None = None
        for source, url, items, note, rules, futures in jobs:
            if rules is None:
                result.skipped[source.id] = budget_note or note
                continue
            all_pieces = [piece for future in futures for piece in future.result()]
            if budget_note and not any(piece.answer is not None for piece in all_pieces):
                result.skipped[source.id] = budget_note
                continue
            incomplete_policy = note
            result.handled_sources.add(source.id)
            result.replaced_reviews += [item.review for item in items if item.review is not None]
            for piece in all_pieces:
                if piece.answer is not None:
                    triaged = _SourceTriage(
                        source,
                        url,
                        piece.items,
                        piece.answer,
                        ruleset,
                        result,
                        checked_at[:10],
                        capabilities,
                        incomplete_policy,
                        logic_types,
                    )
                    triaged.run()
                    continue
                if isinstance(piece.error, BudgetExhausted):
                    budget_note = str(piece.error)
                why = _why(piece.error)
                result.skipped[source.id] = why
                if incomplete_policy:
                    why = f"{why}. {incomplete_policy}"
                for item in piece.items:
                    back_to_people(result, source, url, item, why)
    if client is not None:
        result.usage = client.usage.as_dict(client.budgets)
    return result
