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


_HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"]
MAX_TITLE_CHARS = 300


def _area(raw: bytes, selectors: Sequence[str]) -> Tag | None:
    """선택자로 찾은 본문 영역(스크립트·메뉴 등은 지운다). 맞는 선택자가 없으면 None."""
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
    return area


def html_blocks(raw: bytes, selectors: Sequence[str]) -> list[str] | None:
    """선택자로 본문 영역을 찾아 블록(문단·목록 항목·표 행) 단위 줄 목록을 돌려준다.

    선택자가 하나도 맞지 않으면 None을 돌려준다(화면 구조 변경 신호).
    """
    area = _area(raw, selectors)
    if area is None:
        return None
    for br in area.find_all("br"):
        br.replace_with("\n")
    for cell in area.find_all(["td", "th"]):
        cell.insert_after(" | ")
    for block in area.find_all(_BLOCK_TAGS):
        block.insert_before("\n")
        block.insert_after("\n")
    lines = (line.strip(" |") for line in area.get_text().split("\n"))
    return [line for line in lines if line.strip()]


def _text(tag: Tag) -> str:
    return " ".join(tag.get_text(" ", strip=True).split())


def _first_line(tag: Tag) -> str:
    """목록 항목의 첫 줄(html_blocks가 그 항목에서 처음 내는 줄과 같은 글)."""
    parts = []
    for node in tag.children:
        if isinstance(node, Tag) and node.name in _BLOCK_TAGS:
            break  # 안에 든 블록(중첩 목록 등)은 html_blocks에서 따로 줄이 된다
        if isinstance(node, Tag) and node.name == "br":
            break
        parts.append(node.get_text() if isinstance(node, Tag) else str(node))
    line = " ".join("".join(parts).split())
    return line or next((s.strip() for s in tag.get_text("\n").split("\n") if s.strip()), "")


def list_title(item: Tag, area: Tag) -> str:
    """목록 항목이 속한 목록의 제목: 가장 가까운 앞 제목(h1~h6)과 목록 바로 앞 안내 문장.

    예: 'Prohibited Substances — No individual travelers can import/export medicines including
    the following substances, …'. 항목 하나만 보면 금지 목록인지 허가 목록인지 알 수 없어서
    바뀐 구간과 함께 모델에게 보낸다.
    """
    container = item.find_parent(["ul", "ol"]) or item
    parts: list[str] = []
    heading = container.find_previous(_HEADINGS)
    if heading is not None and area in heading.parents:
        parts.append(_text(heading))
    lead = container.find_previous_sibling()
    if lead is not None and lead.name not in ("ul", "ol", *_HEADINGS):
        text = _text(lead)
        if text and text not in parts:
            parts.append(text)
    return " — ".join(parts)[:MAX_TITLE_CHARS]


def html_list_titles(raw: bytes, selectors: Sequence[str]) -> list[tuple[str, str]]:
    """본문 영역의 목록 항목마다 (항목 첫 줄, 목록 제목)을 문서 순서대로 돌려준다."""
    area = _area(raw, selectors)
    if area is None:
        return []
    pairs = []
    for item in area.find_all("li"):
        title = list_title(item, area)
        first = _first_line(item)
        if title and first:
            pairs.append((first, title))
    return pairs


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
