"""분류(triage) 단계의 공용 데이터 모델과 스키마 상수."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from checker.capabilities import NOT_IN_ENGINE, RULE_TYPES
from checker.config import Source
from llm.client import LlmAnswer, LlmError

RULE_KINDS = ("NEW_RULE", "VALUE_CHANGED", "RULE_REMOVED")
DISMISS_KINDS = ("WORDING_ONLY", "NOT_A_RULE")
COUNTRY_NAMES = {
    "JP": "Japan",
    "US": "the United States",
    "UK": "the United Kingdom",
    "SG": "Singapore",
    "AU": "Australia",
}
# 한 번에 보낼 글자 수 한도. 넘는 묶음은 반으로 나눠 보내고, 한 곳만 담은 묶음이 넘으면 사람에게
# 보낸다. 규칙·capability 목록·표준 로직 유형이 고정으로 들어가서, 규칙이 가장 많은 마약단속부
# 신청 안내(ncd-application, 규칙 34개)는 한 줄 변경만으로 24,837자다(2026-12-10). 옛 한도
# 24,000자에서는 그 페이지의 변경을 모델에 보내지 못했다
MAX_PROMPT_CHARS = 32_000
# 추론 토큰이 바뀐 구간 수에 비례해 늘어서(13곳에 약 1만 토큰) 이보다 많으면 나눠 부른다.
MAX_CHANGES_PER_CALL = 8
# 답이 잘리거나 프롬프트가 너무 길면 묶음을 반으로 나누는데, 두 번까지만(8곳 → 4곳 → 2곳).
# 더 나눌 수 없으면 로직 유형 질문을 빼고 한 번 더 부른다. 모델이 추론을 끝없이 이어 가도 한
# 묶음에서 모델을 부르는 횟수는 모델마다 1+2+4+4=11번을 넘지 않는다. 한 번 부를 때의 실제
# 요청 수 상한(재시도·키 전환 포함)은 README의 '요청 수 상한'.
# 2026-12-02 평가: Nemotron은 일본어 5곳에 출력 17,113토큰, 8곳에서는 24,000토큰을 넘어 잘렸다.
MAX_SPLITS = 2
# 점검 질문 하나의 답(추론 포함) 한도. 넘으면 답이 잘려 아무 답도 얻지 못한다. 한 곳짜리 변경도
# 추론이 길면 24,000토큰을 넘어서(2026-12-11 가상 변경 63회 중 4회) 40,000으로 늘렸다. Nemotron은
# 초당 약 110토큰을 써서 끝까지 쓰면 6분쯤이다. 유지보수 실행의 제한 시간(15분,
# contracts/README.md)에 맞춰 더 늘리지 않는다. 로직 유형 질문을 뺀 재질문은 답이 짧아(같은 날
# 가장 긴 답 12,881토큰) 24,000으로 둔다.
MAX_ANSWER_TOKENS = 40_000
SHORT_ANSWER_TOKENS = 24_000
MIN_QUOTE_CHARS = 8  # 이보다 짧은 인용은 바뀐 줄 전체일 때만 근거로 인정한다
# 며칠분 기준의 기간 단위 → 일. 정책 원본의 며칠분 규정이 "1 month"를 maxDays 30으로,
# "2 month"를 60으로 적은 것을 따른다(jp-days-supply-*). 팀 확인이 필요한 매핑이다.
DAYS_OF = {"day": 1, "days": 1, "week": 7, "weeks": 7, "month": 30, "months": 30}
MAX_PROMPT_RULES = 30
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
                    "old_unit",
                    "new_value",
                    "new_unit",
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
                    "old_unit": _TEXT,
                    "new_value": _TEXT,
                    "new_unit": _TEXT,
                    "effective_from": _TEXT,
                    "quote": _TEXT,
                    "summary_ko": _TEXT,
                },
            },
        }
    },
}
# 표준 로직 유형 목록(정책 원본 폴더 기준). 목록은 이 파일에서만 읽는다
LOGIC_TYPES_FILE = "jp-reference/canonical_logic_types.json"
NO_LOGIC_TYPE = "NONE"


def load_logic_types(policy_root: Path | str | None) -> list[dict]:
    """정책 원본 폴더의 표준 로직 유형. 파일이 없거나 읽지 못하면 빈 목록(대응표 방식)."""
    if policy_root is None:
        return []
    try:
        text = (Path(policy_root) / LOGIC_TYPES_FILE).read_text(encoding="utf-8")
        return [
            {key: str(row[key]) for key in ("canonical_id", "name_ko", "description_ko")}
            for row in json.loads(text)["rows"]
        ]
    except (OSError, ValueError, KeyError, TypeError):
        return []


FIELDS = RESPONSE_SCHEMA["properties"]["items"]["items"]["required"]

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


class PromptTooLong(LlmError):
    """보내기 전에 안 것: 묶음의 프롬프트가 MAX_PROMPT_CHARS를 넘는다."""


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
class Piece:
    """모델에 한 번 보낸(또는 보내지 못한) 구간 묶음과 그 결과."""

    items: list[Item]
    label: str  # 나눈 자리: "" 처음 묶음, "a"·"b" 그 반쪽, "ab"는 앞 반쪽의 뒤 반쪽
    answer: LlmAnswer | None = None
    error: LlmError | None = None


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
