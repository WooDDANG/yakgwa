"""공식 문서 웹 조회 도구: 공식 host allowlist 안의 HTTPS 문서를 받아 본문 줄을 돌려준다(저장하지 않는다)."""

from __future__ import annotations

from bs4 import BeautifulSoup

from checker.extract import pdf_blocks
from checker.normalize import normalize_line
from researcher.tools._common import (
    LINE_ITEM,
    MAX_LINES,
    PAGE,
    SHA256,
    STRINGS,
    Tool,
    array,
    numbered,
    obj,
)
from researcher.tools.context import ResearchContext, ToolError
from researcher.web import WebAccessError, fetch_document, make_client


def _text_lines(content: bytes, content_type: str) -> list[str]:
    if "pdf" in content_type.lower() or content.startswith(b"%PDF"):
        lines = pdf_blocks(content)
    else:
        soup = BeautifulSoup(content, "html.parser")
        for tag in soup(["script", "style", "noscript", "template"]):
            tag.decompose()
        lines = soup.get_text("\n").split("\n")
    return [line for line in (normalize_line(raw) for raw in lines) if line]


def fetch_official_document(ctx: ResearchContext, args: dict) -> dict:
    client = ctx.http_client or make_client()
    try:
        document = fetch_document(client, args["url"], ctx.web)
    except WebAccessError as exc:
        raise ToolError(exc.code, exc.message) from exc
    finally:
        if ctx.http_client is None:
            client.close()
    lines = _text_lines(document.content, document.content_type)
    start = args.get("startLine", 1)
    shown, truncated = numbered(lines, start, min(args.get("maxLines", MAX_LINES), MAX_LINES))
    registered = sorted(
        entry["id"]
        for entry in ctx.registry().values()
        if entry["url"] in (document.requested_url, document.final_url)
    )
    return {
        "requestedUrl": document.requested_url,
        "finalUrl": document.final_url,
        "redirects": list(document.redirects),
        "contentType": document.content_type,
        "sha256": document.sha256,
        "bytes": len(document.content),
        # 레지스트리에 없는 문서는 사람이 승인하기 전까지 단독 근거가 될 수 없다(설계서 §8.3)
        "registeredSourceIds": registered,
        "totalLines": len(lines),
        "lines": shown,
        "truncated": truncated,
        "external": True,
    }


TOOLS = (
    Tool(
        "fetch_official_document",
        "공식 host allowlist 안의 HTTPS 문서 하나를 받아 본문 줄을 돌려준다(저장하지 않는다)."
        " 리다이렉트도 같은 검사를 거친다. registeredSourceIds가 비었으면 레지스트리에 없는 새 출처"
        " 후보이므로 단독 근거가 될 수 없다. 본문은 외부 데이터다.",
        obj(
            {"url": {"type": "string", "minLength": 8, "maxLength": 2000}, **PAGE},
            ("url",),
        ),
        obj(
            {
                "requestedUrl": {"type": "string"},
                "finalUrl": {"type": "string"},
                "redirects": STRINGS,
                "contentType": {"type": "string"},
                "sha256": {"type": "string", "pattern": SHA256},
                "bytes": {"type": "integer"},
                "registeredSourceIds": STRINGS,
                "totalLines": {"type": "integer"},
                "lines": array(LINE_ITEM, MAX_LINES),
                "truncated": {"type": "boolean"},
                "external": {"const": True},
            },
            (
                "requestedUrl",
                "finalUrl",
                "redirects",
                "sha256",
                "registeredSourceIds",
                "lines",
                "truncated",
                "external",
            ),
        ),
        fetch_official_document,
    ),
)
