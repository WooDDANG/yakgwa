"""도구 모듈이 함께 쓰는 것: 도구 정의(`Tool`), 출력 조각, JSON Schema 조각, 공용 크기 한도."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from researcher.tools.context import ResearchContext

# 출력 크기 한도(여러 도구가 함께 쓰는 것. 도구 하나만 쓰는 한도는 그 도구 모듈에 둔다)
MAX_LINES = 200  # get_document·fetch_official_document가 한 번에 돌려주는 줄
MAX_LINE_CHARS = 1_000  # 줄 하나의 글자 수

SHA256 = r"^[0-9a-f]{64}$"
SOURCE_ID = r"^[a-z0-9]+(-[a-z0-9]+)*$"
AREAS = ["CUSTOMS", "PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    input_schema: dict
    output_schema: dict
    run: Callable[[ResearchContext, dict], dict]

    def spec(self) -> dict:
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
        }


# ---------------------------------------------------------------------------
# 출력 조각


def clip(text: object, limit: int = MAX_LINE_CHARS) -> str:
    """글자 수가 limit을 넘으면 앞 limit자에 `…`를 붙인다. 문자열이 아니면 문자열로 바꾼다."""
    text = str(text)
    return text if len(text) <= limit else text[:limit] + "…"


def numbered(lines: list[str], start: int, limit: int) -> tuple[list[dict], bool]:
    """1부터 세는 줄 번호와 줄. start부터 limit줄, 뒤에 더 있으면 truncated."""
    chosen = lines[start - 1 : start - 1 + limit]
    return [{"n": start + i, "text": clip(t)} for i, t in enumerate(chosen)], (
        start - 1 + limit < len(lines)
    )


def evidence_refs(evidence: list[dict] | None) -> list[dict]:
    return [{"sourceId": e["sourceId"], "locator": e["locator"]} for e in evidence or []]


def review(item: dict) -> dict:
    found = item.get("review") or {}
    return {
        "needsHumanReview": bool(found.get("needsHumanReview")),
        "reviewNotes": list(found.get("notes", [])),
    }


# ---------------------------------------------------------------------------
# JSON Schema 조각


def array(items: dict, max_items: int | None = None) -> dict:
    schema = {"type": "array", "items": items}
    if max_items is not None:
        schema["maxItems"] = max_items
    return schema


def obj(properties: dict, required: tuple[str, ...] = (), **extra) -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": list(required),
        "properties": properties,
        **extra,
    }


LINE_ITEM = {
    "type": "object",
    "required": ["n", "text"],
    "additionalProperties": False,
    "properties": {"n": {"type": "integer", "minimum": 1}, "text": {"type": "string"}},
}
STRINGS = {"type": "array", "items": {"type": "string"}}
SOURCE_ID_SCHEMA = {"type": "string", "pattern": SOURCE_ID, "maxLength": 100}
SHA_SCHEMA = {"type": "string", "pattern": SHA256}
NULLABLE_STRING = {"type": ["string", "null"]}
PAGE = {
    "startLine": {"type": "integer", "minimum": 1},
    "maxLines": {"type": "integer", "minimum": 1, "maximum": MAX_LINES},
}
