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
- 성분이 아닌 대상(목적지 분류 등, rule_id `<규정 ID>:*`)의 기준 값 변경은 모델 답의 이전 값을 규칙
  단위로 옮겨, 그 값을 가진 규칙에 맞춘다(예: 영문 개인 수입 안내의 "Up to 2 month supply" → 며칠분
  규정의 maxDays 60). 이전 값이 같은 규칙이 여럿이면 모두 바꾼다(같은 문장을 근거로 한 규정들이다).
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import date
from functools import partial

from checker.capabilities import (
    CAPABILITIES,
    NOT_IN_ENGINE,
    RULE_TYPES,
    VALUE_TYPES,
    Capabilities,
    engine_condition,
)
from checker.compare import RULE_SUFFIX, VERDICT_OF, cites, rule_slug
from checker.config import Source
from checker.normalize import squash
from checker.rules import RuleSet
from checker.tables import _GREEK, clean, term_key
from checker.tables import number as parse_number
from llm.client import BudgetExhausted, LlmAnswer, LlmClient, LlmCutOff, LlmError
from llm.prompts import load_prompt

RULE_KINDS = ("NEW_RULE", "VALUE_CHANGED", "RULE_REMOVED")
DISMISS_KINDS = ("WORDING_ONLY", "NOT_A_RULE")
COUNTRY_NAMES = {
    "JP": "Japan",
    "US": "the United States",
    "UK": "the United Kingdom",
    "SG": "Singapore",
    "AU": "Australia",
}
MAX_PROMPT_CHARS = 24_000  # 한 번에 보낼 글자 수 한도. 넘는 묶음은 반으로 나눠 보낸다
# 추론 토큰이 바뀐 구간 수에 비례해 늘어서(13곳에 약 1만 토큰) 이보다 많으면 나눠 부른다.
MAX_CHANGES_PER_CALL = 8
# 답이 잘리거나 프롬프트가 너무 길면 묶음을 반으로 나누는데, 두 번까지만(8곳 → 4곳 → 2곳).
# 모델이 추론을 끝없이 이어 가도 한 묶음에서 모델을 부르는 횟수는 모델마다 1+2+4=7번을 넘지
# 않는다. 한 번 부를 때의 실제 요청 수 상한(재시도·키 전환 포함)은 README의 '요청 수 상한'.
# 2026-12-02 평가: Nemotron은 일본어 5곳에 출력 17,113토큰, 8곳에서는 24,000토큰을 넘어 잘렸다.
MAX_SPLITS = 2
MIN_QUOTE_CHARS = 8  # 이보다 짧은 인용은 바뀐 줄 전체일 때만 근거로 인정한다
# 며칠분 기준의 기간 단위 → 일. 정책 원본의 며칠분 규정이 "1 month"를 maxDays 30으로,
# "2 month"를 60으로 적은 것을 따른다(jp-days-supply-*). 팀 확인이 필요한 매핑이다.
DAYS_OF = {"day": 1, "days": 1, "week": 7, "weeks": 7, "month": 30, "months": 30}
SCHEMA_NAME = "regulation_changes"

_TEXT = {"type": "string"}
RESPONSE_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["items"],
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": [
                    "change",
                    "kind",
                    "condition_type",
                    "ingredient",
                    "applies_to",
                    "old_value",
                    "new_value",
                    "unit",
                    "effective_from",
                    "quote",
                    "summary_ko",
                ],
                "properties": {
                    "change": {"type": "integer"},
                    "kind": {"type": "string", "enum": [*RULE_KINDS, *DISMISS_KINDS]},
                    "condition_type": {
                        "type": "string",
                        "enum": [*RULE_TYPES, NOT_IN_ENGINE, "NONE"],
                    },
                    "ingredient": _TEXT,
                    "applies_to": _TEXT,
                    "old_value": _TEXT,
                    "new_value": _TEXT,
                    "unit": _TEXT,
                    "effective_from": _TEXT,
                    "quote": _TEXT,
                    "summary_ko": _TEXT,
                },
            },
        }
    },
}

# 분류를 돕는 영어 예시. 조건 유형의 이름과 뜻은 판정 엔진의 capability 목록(설명)에서 온다.
# 엔진에 규칙 유형이 더해지면 예시 없이 설명만으로 프롬프트에 들어간다.
CONDITION_HINTS = {
    "prohibited": "the medicine or ingredient may not be brought in at all.",
    "approval_required": "a permit or approval must be obtained before travel.",
    "concentration_limit": 'the rule applies above a content percentage (e.g. "10% or less is '
    'excluded").',
    "quantity_limit": "a limit on the total amount of an ingredient (mg, g).",
    "days_supply_limit": "a limit on the days or months of supply.",
    "count_limit": "a limit on the number of items (e.g. 24 units per item) for given product "
    "forms such as ointments or eye drops.",
    "requires_review": "the official text sets a rule that can only be decided case by case.",
    "no_restriction_found": "the official text says the medicine or ingredient is not restricted.",
}
NOT_IN_ENGINE_HINT = (
    "the rule fits none of the rule types above, e.g. a document must be carried or submitted, "
    "a condition on a document (e.g. issued within 3 months), or a limit that depends on the "
    "product form (oil, powder, liquid) such as ppm residue limits. A person will review it."
)


def condition_lines(capabilities: Capabilities | None = None) -> str:
    """분류 프롬프트의 condition_type 목록. 판정 엔진의 capability 목록에서 만든다."""
    lines = []
    for capability in capabilities.items if capabilities is not None else CAPABILITIES:
        hint = CONDITION_HINTS.get(capability.rule_type)
        lines.append(
            f"- {capability.rule_type}: {capability.description}" + (f" ({hint})" if hint else "")
        )
        if capabilities is not None:
            contract = {
                "targets": capability.accepted_targets,
                "parameters": capability.parameters,
                "inputs": capability.possible_inputs,
            }
            lines.append(json.dumps(contract, ensure_ascii=False, separators=(",", ":")))
    lines.append(f"- {NOT_IN_ENGINE}: {NOT_IN_ENGINE_HINT}")
    return "\n".join(lines)


# 조건 유형 목록은 판정 엔진의 capability 목록에서 만들어 한 번만 채운다.
_CONDITIONS = condition_lines()


def system_prompt(country: str, capabilities: Capabilities | None = None) -> str:
    """분류 프롬프트(`prompts/triage_system.txt`)에 나라 이름과 조건 유형 목록을 채운다."""
    conditions = _CONDITIONS if capabilities is None else condition_lines(capabilities)
    return load_prompt("triage_system", country=country, conditions=conditions)


# 규칙에 쓰이는 단위가 붙은 숫자(기간·함량·양). "January 6th", "10MB"는 해당하지 않는다.
_UNIT_NUMBER = re.compile(
    r"(\d+(?:\.\d+)?)\s*(%|ppm|mg|μg|µg|ml|g(?![a-z])|days?(?![a-z])|weeks?(?![a-z])|"
    r"months?(?![a-z])|years?(?![a-z])|日分|日|週間|か月|年分|錠|カプセル|包)"
)


# 날짜는 기간이 아니다: "令和2年9月1日", "平成31年1月1日", "9月1日", "2020年4月"의
# '日'·'年'은 빼고 본다.
_DATES = re.compile(
    r"(?:(?:令和|平成|昭和)\s*\d+|\d{4})\s*年(?:\s*\d+\s*月(?:\s*\d+\s*日)?)?|\d+\s*月\s*\d+\s*日"
)


def unit_numbers(lines: list[str]) -> set[tuple[str, str]]:
    text = _DATES.sub(" ", unicodedata.normalize("NFKC", " ".join(lines)))
    return {(str(float(n)), unit.rstrip("s")) for n, unit in _UNIT_NUMBER.findall(text.lower())}


# 규정의 효력을 정하는 말(#213): 금지·허가 표현과 규제 대상 이름. 이 말이 구간 앞뒤에서
# 생기거나 사라지면 모델이 '문구만 바뀜'이라 해도 사람에게 보낸다(숫자 보호와 같은 방식).
# 2026-12-06 재실행에서 모델이 WORDING_ONLY로 넘긴 A-2(허가 대상에 각성제 원료 추가)와
# B-6(각성제 원료·에페드린 수입 금지 문장 삭제)이 근거다. 위에서부터 찾고 찾은 곳은 지워서
# '覚醒剤原料' 안의 '覚醒剤'을 따로 세지 않는다.
# 영어는 명시적 금지와 규제 대상 이름만 본다. 허가 기관 페이지라 'permit'·'approved'·
# 'cannot'이 신청 안내(메일 장애, 신청서 작성 요령)에 늘 나와서, 넣으면 평가 잡음 31곳 중
# 4곳을 사람에게 보냈다. 지금 목록은 일본어·영어 보관본 11쌍의 잡음 31곳 중 0곳, 규정 변경
# 8곳 중 6곳에 걸린다(2026-12-06 측정). 같은 말이 양쪽에 있으면 개수·순서는 보지 않는다.
_RULE_TERMS = tuple(
    (key, re.compile(pattern))
    for key, pattern in (
        # 금지가 부정으로 풀린 말. '금지' 앞에서 찾아 지운다.
        (
            "not banned",
            r"禁止(?:されて|され|して)?(?:いません|いない|ません|ない)|"
            r"금지(?:되|하)지\s*않|\bnot (?:be )?(?:prohibited|forbidden|banned)\b",
        ),
        # 금지·불가
        ("ban", r"禁止|금지|prohibit\w*|forbid\w*|\bban(?:s|ned)?\b|illegal"),
        (
            "cannot",
            r"できません|できない|認められません|認められない|불가(?!피|결)|할 수 없|"
            r"\bnot (?:be )?(?:allowed|permitted)\b",
        ),
        ("punished", r"処罰|처벌|punish\w*|penalt\w*"),
        # 허가·승인
        ("permit", r"許可|허가"),
        ("approval", r"承認|승인"),
        # 규제 대상
        ("stimulant raw material", r"覚醒剤原料|각성제\s*원료|stimulants? raw materials?"),
        ("stimulant", r"覚醒剤|각성제|stimulants?\b"),
        ("narcotic", r"麻薬|마약|narcotics?\b"),
        ("psychotropic", r"向精神薬|향정신|psychotropics?\b"),
        ("cannabis", r"大麻|대마|cannabis|marijuana"),
        ("ephedrine", r"エフェドリン|에페드린|ephedrine"),
    )
)


# 성분명 대조용: term_key처럼 공백과 하이픈을 지운다.
_DASHES_AND_SPACES = re.compile(r"[\s\-‐‑‒–—―−]+")


def rule_terms(lines: list[str], ingredients: frozenset[str] = frozenset()) -> set[str]:
    """구간에 있는 규정 효력의 말(_RULE_TERMS의 key)과 규칙 성분명.

    ingredients는 이 출처를 인용하는 규칙의 성분명·별칭(term_key 형태)이다. 본문도
    term_key와 같이 제로폭 문자를 지우고(clean) 그리스 문자를 이름으로 바꿔 대조한다.
    """
    text = unicodedata.normalize("NFKC", clean(" ".join(lines))).casefold()
    text = text.replace("覚せい剤", "覚醒剤")  # 같은 법률 용어의 옛 표기
    compact = _DASHES_AND_SPACES.sub("", text.translate(_GREEK))
    found = {name for name in ingredients if name in compact}
    for key, pattern in _RULE_TERMS:
        text, hits = pattern.subn(" ", text)
        if hits:
            found.add(key)
    return found


def contradicts_itself(finding: dict) -> bool:
    """'규칙 아님'·'문구만'이라면서 시행일·조건 유형·값을 적은 답(2026-12-02 평가의 ERNIE B1)."""
    filled = finding["effective_from"] or finding["new_value"] or finding["old_value"]
    return bool(filled) or finding["condition_type"] not in ("", "NONE")


@dataclass
class Item:
    """모델에게 보낼 바뀐 구간 하나."""

    number: int
    origin: str  # "text"(본문 구간) 또는 "note"(표 주석)
    removed: list[str]
    added: list[str]
    context_before: list[str] = field(default_factory=list)
    context_after: list[str] = field(default_factory=list)
    rule_id: str | None = None
    review: dict | None = None  # note 항목이 대신하는 compare의 needs_review 항목
    # 바뀐 줄이 목록 항목이면 그 목록의 제목(모델에게 문맥으로만 주고 인용 검사에는 쓰지 않는다)
    list_title: str | None = None

    def as_change(self) -> dict:
        change = {
            "removed": self.removed,
            "added": self.added,
            "context_before": self.context_before,
            "context_after": self.context_after,
        }
        if self.list_title:
            change["list_title"] = self.list_title
        return change


@dataclass
class TriageResult:
    changes: list[dict] = field(default_factory=list)
    needs_review: list[dict] = field(default_factory=list)
    dismissed: list[dict] = field(default_factory=list)
    handled_sources: set[str] = field(default_factory=set)  # TEXT_CHANGED를 이 결과로 대신함
    replaced_reviews: list[dict] = field(default_factory=list)  # 대신한 NOTE_CHANGED 항목
    skipped: dict[str, str] = field(default_factory=dict)  # LLM을 쓰지 못한 출처와 까닭
    usage: dict = field(default_factory=dict)

    def replaces(self, review: dict) -> bool:
        return any(review is item for item in self.replaced_reviews)


def build_items(outcome, comparison) -> list[Item]:
    items = [
        Item(
            0,  # 번호는 아래에서 매긴다
            "text",
            hunk["removed"],
            hunk["added"],
            hunk["context_before"],
            hunk["context_after"],
            list_title=hunk.get("list_title"),
        )
        for hunk in outcome.hunks
    ]
    for review in comparison.needs_review if comparison else []:
        if review.get("reason") == "NOTE_CHANGED" and review["source_id"] == outcome.source_id:
            row = review["source_rows"][0] if review["source_rows"] else {}
            items.append(
                Item(
                    0,
                    "note",
                    [review["old_note"]] if review["old_note"] else [],
                    [review["new_note"]] if review["new_note"] else [],
                    [f"Table row: {row.get('text', '')}"],
                    rule_id=review["rule_id"],
                    review=review,
                )
            )
    for number, item in enumerate(items, start=1):
        item.number = number
    return items


MAX_PROMPT_RULES = 30


def build_messages(
    source: Source,
    url: str,
    items: list[Item],
    rules: list[dict],
    capabilities: Capabilities | None = None,
) -> list[dict]:
    lines = [f"Page: {source.id} ({url})", f"Country: {source.country}", ""]
    lines.append("Existing rules relevant to this page:")
    if rules:
        for rule in rules[:MAX_PROMPT_RULES]:
            value = (
                f" {rule.get('value')} {rule.get('unit')}" if rule.get("value") is not None else ""
            )
            lines.append(
                f"- {rule['rule_id']}: {rule['condition_type']} {rule['ingredient_inn']}{value}"
            )
            if "regulation_id" in rule:
                policy = rule.get("policy_record") or {}
                scope = policy.get("target", rule.get("applies_to"))
                parameters = policy.get("parameters")
                evidence = rule.get("source_ids")
                policy_evidence = policy.get("evidence")
                if isinstance(policy_evidence, list):
                    # 인용문·번역·위치는 길어 프롬프트 한도를 넘기므로 근거 출처 ID만 보인다(#461)
                    source_ids = dict.fromkeys(
                        source_id
                        for item in policy_evidence
                        if isinstance(item, dict)
                        and isinstance(source_id := item.get("sourceId"), str)
                        and source_id.strip()
                    )
                    evidence = list(source_ids) or evidence
                lines.append(
                    f"  scope={scope} parameters={parameters} "
                    f"effective={rule.get('effective_from')}..{rule.get('effective_until')} "
                    f"verdict={rule.get('verdict_if_triggered')} evidence={evidence}"
                )
        if len(rules) > MAX_PROMPT_RULES:
            lines.append("- Additional existing rules were omitted.")
    else:
        lines.append("- none")
    for item in items:
        lines += [
            "",
            f"Change {item.number}" + (" (a table note)" if item.origin == "note" else ""),
        ]
        if item.list_title:
            lines.append(f"  List: {item.list_title}")
        lines += [f"  {line}" for line in item.context_before]
        lines += [f"- {line}" for line in item.removed]
        lines += [f"+ {line}" for line in item.added]
        lines += [f"  {line}" for line in item.context_after]
    country = COUNTRY_NAMES.get(source.country, source.country)
    return [
        {"role": "system", "content": system_prompt(country, capabilities)},
        {"role": "user", "content": "\n".join(lines)},
    ]


def prompt_too_long(
    source: Source,
    url: str,
    rules: list[dict],
    items: list[Item],
    *,
    capabilities: Capabilities | None = None,
) -> bool:
    messages = build_messages(source, url, items, rules, capabilities)
    return sum(len(m["content"]) for m in messages) > MAX_PROMPT_CHARS


class PromptTooLong(LlmError):
    """보내기 전에 안 것: 묶음의 프롬프트가 MAX_PROMPT_CHARS를 넘는다."""


@dataclass
class Piece:
    """모델에 한 번 보낸(또는 보내지 못한) 구간 묶음과 그 결과."""

    items: list[Item]
    label: str  # 나눈 자리: "" 처음 묶음, "a"·"b" 그 반쪽, "ab"는 앞 반쪽의 뒤 반쪽
    answer: LlmAnswer | None = None
    error: LlmError | None = None


def ask_in_halves(
    items: list[Item],
    ask: Callable[[list[Item], str], LlmAnswer],
    too_long: Callable[[list[Item]], bool] | None = None,
    max_splits: int = MAX_SPLITS,
) -> list[Piece]:
    """묶음을 한 번에 부르고, 너무 크면 반으로 나눠 다시 부른다.

    너무 크다는 것은 답이 잘렸거나(LlmCutOff) 보내기 전에 too_long이 참인 것이다. 나누기는
    max_splits번까지 하고, 그래도 크면 그 묶음을 error와 함께 돌려준다. 다른 실패는 나눠도
    나아지지 않으므로 나누지 않는다. 하루 한도를 다 쓰면(BudgetExhausted) 남은 묶음은 부르지
    않는다. ask(묶음, 나눈 자리)는 답을 돌려주거나 LlmError를 던진다. 돌려주는 묶음들은 items를
    순서대로 빠짐없이 나눈다.
    """
    pieces: list[Piece] = []
    stopped: BudgetExhausted | None = None

    def visit(batch: list[Item], label: str) -> None:
        nonlocal stopped
        error: LlmError | None = stopped
        if error is None and too_long is not None and too_long(batch):
            error = PromptTooLong("바뀐 곳이 너무 길어 모델을 부르지 않음(사람이 확인)")
        if error is None:
            try:
                pieces.append(Piece(batch, label, answer=ask(batch, label)))
                return
            except BudgetExhausted as exc:
                error = stopped = exc
            except LlmError as exc:
                error = exc
        too_big = isinstance(error, (LlmCutOff, PromptTooLong))
        if too_big and len(batch) > 1 and len(label) < max_splits:
            middle = (len(batch) + 1) // 2
            visit(batch[:middle], label + "a")
            visit(batch[middle:], label + "b")
            return
        pieces.append(Piece(batch, label, error=error))

    visit(list(items), "")
    return pieces


def _number(text: str) -> int | float | None:
    try:
        return parse_number(text)
    except ValueError:
        return None


FIELDS = RESPONSE_SCHEMA["properties"]["items"]["items"]["required"]


def normalise_finding(raw: dict, capabilities: Capabilities | None = None) -> dict:
    finding = {key: str(raw.get(key) or "").strip() for key in FIELDS if key != "change"}
    finding["change"] = raw.get("change")
    finding["ingredient"] = finding["ingredient"].lower()
    finding["condition_type"] = condition_of(finding["condition_type"], capabilities)
    return finding


def condition_of(name: str, capabilities: Capabilities | None = None) -> str:
    """모델이 적은 조건 유형을 판정 엔진의 ruleType으로 맞춘다.

    저장해 둔 예전 답의 이름(PERMIT_REQUIRED 등)은 옮기고, 엔진에 없는 이름(예전의
    DOCUMENT_REQUIRED·OTHER나 스키마를 어긴 이름)은 엔진에 없는 유형(NOT_IN_ENGINE)으로 본다.
    빈 값과 NONE은 그대로다.
    """
    condition = engine_condition(name)
    known = RULE_TYPES if capabilities is None else capabilities.rule_types
    if condition in ("", "NONE", *known):
        return condition
    return NOT_IN_ENGINE


def verify(finding: dict, item: Item) -> dict:
    """코드 검사. 하나라도 False면 changes로 보내지 않는다."""
    kind = finding["kind"]
    if kind == "RULE_REMOVED":
        source_lines = item.removed + item.context_before + item.context_after
    elif kind in DISMISS_KINDS:
        source_lines = item.removed + item.added + item.context_before + item.context_after
    else:
        source_lines = item.added + item.context_before + item.context_after
    quote = squash(finding["quote"])
    whole_lines = {squash(line) for line in item.removed + item.added}
    long_enough = len(quote) >= MIN_QUOTE_CHARS or quote in whole_lines
    checks = {
        "quote_found": bool(quote) and long_enough and quote in squash("\n".join(source_lines))
    }
    value = finding["old_value"] if kind == "RULE_REMOVED" else finding["new_value"]
    for name in ("old_value", "new_value"):
        if finding[name] and _number(finding[name]) is None:
            checks["values_are_numbers"] = False
    if value and (parsed := _number(value)) is not None:
        quote_text = unicodedata.normalize("NFKC", finding["quote"])
        pattern = rf"(?<![\d.]){re.escape(str(parsed))}(?![\d])"
        checks["number_in_quote"] = re.search(pattern, quote_text) is not None
    if finding["effective_from"]:
        try:
            date.fromisoformat(finding["effective_from"])
        except ValueError:
            checks["date_valid"] = False
    if kind in RULE_KINDS:
        checks["condition_type_given"] = finding["condition_type"] not in ("", "NONE")
    return checks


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
    ):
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
        return {
            "source_id": self.source.id,
            "source_url": self.url,
            "part": item.number,
            "origin": item.origin,
            "rule_id": item.rule_id,
            "change": item.as_change(),
            "llm": llm,
            "checks": checks,
        }

    def review(self, kind: str, reason: str, note: str, entry: dict) -> None:
        if self.incomplete_policy and self.incomplete_policy != note:
            note = f"{note}. {self.incomplete_policy}"
        self.result.needs_review.append({"type": kind, "reason": reason, "note": note, **entry})

    def run(self) -> None:
        classified: set[int] = set()
        for raw in self.answer.data.get("items", []):
            item = self.items.get(raw.get("change")) if isinstance(raw, dict) else None
            if item is None:
                continue  # 없는 번호를 가리키는 답은 버린다(그 구간은 아래에서 사람에게 간다)
            classified.add(item.number)
            finding = normalise_finding(raw, self.capabilities)
            self.route(finding, item, verify(finding, item))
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
            elif before != after:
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
        shared = [] if rule is not None else self.shared_target_rules(finding)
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

    def shared_target_rules(self, finding: dict) -> list[tuple[dict, int | float]]:
        """성분이 아닌 대상의 규칙 중 모델 답의 이전 값과 같은 값을 가진 것과 규칙 단위의 새 값."""
        condition = finding["condition_type"]
        if finding["ingredient"] or condition not in VALUE_TYPES:
            return []
        found = []
        for rule in self.ruleset.rules:
            if (
                rule.get("ingredient_inn") != "*"
                or rule["condition_type"] != condition
                or not cites(rule, self.source)
            ):
                continue
            old = _in_unit(finding["old_value"], finding["unit"], rule.get("unit"))
            new = _in_unit(finding["new_value"], finding["unit"], rule.get("unit"))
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
                "note": "LLM이 바뀐 문단에서 뽑은 규칙 초안이다. 성분명(INN)과 판정을 확인한다",
            }
        )


def _period_relation(existing_end: str | None, proposed_start: str) -> str:
    """기존 규정의 종료일은 포함한다. 후보 시행일을 확인하기 전에는 검토를 생략하지 않는다."""
    if not existing_end or not proposed_start:
        return "UNKNOWN"
    try:
        ended = date.fromisoformat(existing_end) < date.fromisoformat(proposed_start)
    except ValueError:
        return "UNKNOWN"
    return "ENDED_BEFORE_PROPOSED_START" if ended else "POTENTIAL_OVERLAP"


def _in_unit(text: str, unit: str, rule_unit: str | None) -> float | None:
    """모델 답의 값을 규칙 단위로 옮긴다. 옮길 수 없으면 None."""
    number = _number(text) if text else None
    if number is None:
        return None
    unit = unit.strip().lower()
    if unit == (rule_unit or "").lower():
        return number
    if rule_unit == "days" and unit in DAYS_OF:
        return number * DAYS_OF[unit]
    return None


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


def back_to_people(result: TriageResult, source: Source, url: str, item: Item, why: str) -> None:
    """모델 답을 쓸 수 없는 구간은 원래 모습(TEXT_CHANGED·NOTE_CHANGED)으로 사람에게 보낸다."""
    if item.origin == "note" and item.review is not None:
        result.needs_review.append({**item.review, "part": item.number, "llm_status": why})
        return
    result.needs_review.append(
        {
            "type": "TEXT_CHANGED",
            "source_id": source.id,
            "source_url": url,
            "part": item.number,
            "hunks": [item.as_change()],
            "llm_status": why,
        }
    )


def _ask_model(
    client: LlmClient,
    source,
    url,
    rules,
    batch,
    _label,
    *,
    capabilities: Capabilities | None = None,
) -> LlmAnswer:
    messages = build_messages(source, url, batch, rules, capabilities)
    schema = RESPONSE_SCHEMA
    if capabilities is not None:
        schema = deepcopy(RESPONSE_SCHEMA)
        fields = schema["properties"]["items"]["items"]["properties"]
        fields["condition_type"]["enum"] = [*capabilities.rule_types, NOT_IN_ENGINE, "NONE"]
    return client.complete_json(messages, SCHEMA_NAME, schema)


def _why(error: LlmError) -> str:
    if isinstance(error, (BudgetExhausted, PromptTooLong)):
        return str(error)
    return f"LLM 호출 실패: {error}"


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
) -> TriageResult:
    """바뀐 곳이 있는 출처마다 모델을 한 번 부른다(구간이 많으면 MAX_CHANGES_PER_CALL씩 나눠서).

    답이 잘린 묶음은 반으로 나눠 다시 부른다(ask_in_halves). client가 None이면 모두 건너뛴다.
    부르지 못한 묶음의 구간은 사람에게 보낸다.
    """
    result = TriageResult()
    ruleset = ruleset or RuleSet()
    budget_note: str | None = None
    for outcome in outcomes:
        source = sources.get(outcome.source_id)
        items = build_items(outcome, comparison) if source else []
        if not items:
            continue
        url = outcome.fetched_url or source.url
        if client is None or budget_note:
            result.skipped[source.id] = budget_note or disabled_reason
            continue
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
        result.handled_sources.add(source.id)
        result.replaced_reviews += [item.review for item in items if item.review is not None]
        # 새로 더한 비교 후보가 프롬프트에 못 들어갈 때만 불완전한 비교로 표시한다. 이 출처를
        # 인용하는 규칙은 후보 뒤에 붙고 예전처럼 한도까지만 보인다(인용 규칙이 많은 출처의
        # 모든 변경이 사람 확인으로 가지 않게 한다).
        incomplete_policy = None
        if ruleset.format == "policy-source" and len(candidates) > MAX_PROMPT_RULES:
            omitted = sorted(
                {
                    rule.get("regulation_id") or rule["rule_id"]
                    for rule in candidates[MAX_PROMPT_RULES:]
                }
            )
            incomplete_policy = (
                f"비교 후보 {len(candidates)}건을 모두 제시할 수 없어 사람 확인이 필요하다. "
                f"누락 후보: {', '.join(omitted)}"
            )
        ask = partial(_ask_model, client, source, url, rules, capabilities=capabilities)
        too_long = partial(prompt_too_long, source, url, rules, capabilities=capabilities)
        for start in range(0, len(items), MAX_CHANGES_PER_CALL):
            chunk = items[start : start + MAX_CHANGES_PER_CALL]
            if budget_note is not None:
                pieces = [Piece(chunk, "", error=BudgetExhausted(budget_note))]
            else:
                pieces = ask_in_halves(chunk, ask, too_long)
            for piece in pieces:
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
