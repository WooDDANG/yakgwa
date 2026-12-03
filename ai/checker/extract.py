"""HTML·PDF에서 본문 줄을 뽑는다."""

from __future__ import annotations

import io
import re
from collections.abc import Sequence
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag

_REMOVE = "script, style, noscript, nav, header, footer, form, iframe, svg"
_BLOCK_TAGS = [
    "p", "div", "li", "tr", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6",
    "section", "article", "ul", "ol", "dl", "table", "thead", "tbody", "blockquote",
    "pre", "main", "figure", "figcaption", "caption",
]  # fmt: skip


def html_blocks(raw: bytes, selectors: Sequence[str]) -> list[str] | None:
    """선택자로 본문 영역을 찾아 블록(문단·목록 항목·표 행) 단위 줄 목록을 돌려준다.

    선택자가 하나도 맞지 않으면 None을 돌려준다(화면 구조 변경 신호).
    """
    soup = BeautifulSoup(raw, "html.parser")  # 문자 인코딩은 meta·내용으로 자동 판별
    area: Tag | None = None
    for selector in selectors:
        area = soup.select_one(selector)
        if area is not None:
            break
    if area is None:
        return None
    for tag in area.select(_REMOVE):
        tag.decompose()
    for br in area.find_all("br"):
        br.replace_with("\n")
    for cell in area.find_all(["td", "th"]):
        cell.insert_after(" | ")
    for block in area.find_all(_BLOCK_TAGS):
        block.insert_before("\n")
        block.insert_after("\n")
    lines = (line.strip(" |") for line in area.get_text().split("\n"))
    return [line for line in lines if line.strip()]


def pdf_blocks(raw: bytes) -> list[str]:
    """PDF의 텍스트를 줄 단위로 돌려준다(표 구조는 다음 단계의 전용 파서가 다룬다)."""
    import pdfplumber  # 무거운 의존성이라 PDF를 읽을 때만 불러온다

    lines: list[str] = []
    with pdfplumber.open(io.BytesIO(raw)) as pdf:
        for page in pdf.pages:
            text = page.extract_text() or ""
            lines.extend(line for line in text.split("\n") if line.strip())
    return lines


def find_link(raw: bytes, base_url: str, link_text: re.Pattern[str]) -> str | None:
    """글자가 link_text와 맞는 첫 링크의 절대 주소."""
    soup = BeautifulSoup(raw, "html.parser")
    for anchor in soup.find_all("a", href=True):
        if link_text.search(anchor.get_text(" ", strip=True)):
            return urljoin(base_url, anchor["href"])
    return None
