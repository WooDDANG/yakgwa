"""원문 스냅샷 한 버전의 업데이트 일자(#325).

Delta v2의 시행일은 근거 출처 문서의 업데이트 일자로 정한다(ADR-0012). 버전 하나의 업데이트 일자는
다음 순서로 처음 찾은 근거로 정한다. 모델을 쓰지 않고 정해진 규칙으로만 찾는다.

1. 원문 일자(`SOURCE_TEXT_DATE`): 정규화한 본문 줄에 적힌 개정·갱신 일자와 표에 적힌 판 날짜.
   "最終更新日：2024年4月1日", "令和6年4月1日改正", "Last updated: 12 December 2024"처럼
   개정·갱신을 뜻하는 말 바로 앞뒤에 붙은 날짜만 본다. "令和2年9月1日以降"처럼 그런 말이 붙지
   않은 날짜는 보지 않는다.
2. 문서 메타데이터(`SOURCE_METADATA_DATE`): 받을 때의 HTTP `Last-Modified`, HTML `<meta>`의 수정
   일자(`article:modified_time`, `dcterms.modified` 등), PDF 정보 사전의 `ModDate`.
3. 수집 시점(`SNAPSHOT_COLLECTED_DATE`): 이 버전을 처음 수집한 시각.

같은 근거 안에서 일자가 여럿이면 가장 늦은 일자를 쓴다.
"""

from __future__ import annotations

import calendar
import io
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from email.utils import parsedate_to_datetime

from checker.store import SnapshotVersion

TEXT, METADATA, COLLECTED = "SOURCE_TEXT_DATE", "SOURCE_METADATA_DATE", "SNAPSHOT_COLLECTED_DATE"
BASIS_KO = {TEXT: "원문 일자", METADATA: "문서 메타데이터", COLLECTED: "수집 시점"}
RANK = {TEXT: 0, METADATA: 1, COLLECTED: 2}  # 같은 일자면 앞의 근거를 고른다

_MONTH_NUM = {m.lower(): i for i, m in enumerate(calendar.month_abbr[1:], 1)}
_MONTH = rf"({'|'.join(calendar.month_abbr[1:])})[a-z]*\.?"
_ORDINAL = r"(?:st|nd|rd|th)?"
# 날짜 표기(이름 있는 그룹 하나에 날짜 전체). NFKC로 전각 숫자·콜론을 바꾼 뒤에 찾는다.
_DATE = (
    r"(?P<date>"
    r"\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日"
    r"|(?:令和|平成)\s*(?:\d{1,2}|元)\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日"
    r"|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}"
    rf"|\d{{1,2}}{_ORDINAL}\.?\s+{_MONTH},?\s+\d{{4}}"
    rf"|{_MONTH}\s+\d{{1,2}}{_ORDINAL},?\s+\d{{4}}"
    r")"
)
_JA_WORD = r"(?:最終更新日?|更新日|最終改正日?|改正日|改訂日|最終改訂日?|更新|改正|改訂)"
_EN_WORD = r"(?:last\s+(?:updated?|modified|revised)|updated|revised|modified)(?:\s+on)?"
# 개정·갱신을 뜻하는 말 뒤의 날짜("最終更新日：…", "Last updated: …")와
# 앞의 날짜("…改正", "… updated")
_REVISION = (
    re.compile(rf"(?:{_JA_WORD}|\b{_EN_WORD})\s*[:：]?\s*[（(\[【]?\s*{_DATE}", re.IGNORECASE),
    re.compile(rf"{_DATE}\s*[)）\]】]?\s*(?:{_JA_WORD}|\b{_EN_WORD}\b)", re.IGNORECASE),
)
_ERA = {"令和": 2018, "平成": 1988}
_META_NAMES = {
    "article:modified_time",
    "og:updated_time",
    "dcterms.modified",
    "dc.date.modified",
    "last-modified",
    "lastmod",
    "date.modified",
}


@dataclass(frozen=True)
class SourceDate:
    """버전 하나의 업데이트 일자와 그 근거."""

    date: str  # YYYY-MM-DD
    basis: str  # SOURCE_TEXT_DATE, SOURCE_METADATA_DATE, SNAPSHOT_COLLECTED_DATE
    detail: str  # 고른 일자를 찾은 곳(원문 발췌, 메타데이터 이름과 값, 수집 시각)


def _iso(year: int, month: int, day: int) -> str | None:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def parse_date(text: str) -> str | None:
    """날짜 표기 하나를 YYYY-MM-DD로 바꾼다(읽을 수 없으면 None)."""
    text = unicodedata.normalize("NFKC", text).strip()
    if m := re.fullmatch(
        r"(令和|平成)\s*(\d{1,2}|元)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", text
    ):
        year = 1 if m[2] == "元" else int(m[2])
        return _iso(_ERA[m[1]] + year, int(m[3]), int(m[4]))
    if m := re.fullmatch(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", text):
        return _iso(int(m[1]), int(m[2]), int(m[3]))
    if m := re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", text):
        return _iso(int(m[1]), int(m[2]), int(m[3]))
    if m := re.fullmatch(rf"(\d{{1,2}}){_ORDINAL}\.?\s+{_MONTH},?\s+(\d{{4}})", text, re.I):
        return _iso(int(m[3]), _MONTH_NUM[m[2][:3].lower()], int(m[1]))
    if m := re.fullmatch(rf"{_MONTH}\s+(\d{{1,2}}){_ORDINAL},?\s+(\d{{4}})", text, re.I):
        return _iso(int(m[3]), _MONTH_NUM[m[1][:3].lower()], int(m[2]))
    return None


def revision_dates(lines: Iterable[str]) -> list[tuple[str, str]]:
    """본문 줄에 적힌 개정·갱신 일자들. [(YYYY-MM-DD, 찾은 글)]"""
    found = []
    for line in lines:
        text = unicodedata.normalize("NFKC", line)
        for pattern in _REVISION:
            for match in pattern.finditer(text):
                parsed = parse_date(match["date"])
                if parsed:
                    found.append((parsed, match[0].strip()))
    return found


def _http_date(value: str) -> str | None:
    try:
        return parsedate_to_datetime(value).date().isoformat()
    except (TypeError, ValueError, IndexError):
        return None


def _iso_prefix(value: str) -> str | None:
    if len(value) >= 10 and value[4] == "-" and value[7] == "-":
        try:
            return date.fromisoformat(value[:10]).isoformat()
        except ValueError:
            return None
    return None


def _meta_date(value: str) -> str | None:
    """`2024-12-12T09:00:00+09:00`, `2024-12-12`, HTTP 날짜를 YYYY-MM-DD로."""
    value = value.strip()
    return _iso_prefix(value) or _http_date(value)


def _html_meta_dates(raw: bytes) -> list[tuple[str, str]]:
    from bs4 import BeautifulSoup

    found = []
    for meta in BeautifulSoup(raw, "html.parser").find_all("meta"):
        name = (meta.get("name") or meta.get("property") or meta.get("http-equiv") or "").lower()
        if name in _META_NAMES and meta.get("content"):
            parsed = _meta_date(meta["content"])
            if parsed:
                found.append((parsed, f"<meta {name}> {meta['content']}"))
    return found


def _pdf_meta_dates(raw: bytes) -> list[tuple[str, str]]:
    import pdfplumber  # 무거운 의존성이라 PDF를 읽을 때만 불러온다

    try:
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            value = str((pdf.metadata or {}).get("ModDate") or "")
    except Exception:  # noqa: BLE001 - 읽지 못한 PDF는 메타데이터가 없는 것으로 본다
        return []
    m = re.match(r"(?:D:)?(\d{4})(\d{2})(\d{2})", value)
    parsed = _iso(int(m[1]), int(m[2]), int(m[3])) if m else None
    return [(parsed, f"PDF ModDate {value}")] if parsed else []


def metadata_dates(version: SnapshotVersion) -> list[tuple[str, str]]:
    """문서 메타데이터의 수정 일자들. [(YYYY-MM-DD, 찾은 곳)]"""
    found = []
    if version.last_modified and (parsed := _http_date(version.last_modified)):
        found.append((parsed, f"HTTP Last-Modified: {version.last_modified}"))
    if version.raw:
        if version.ext == "pdf" or version.raw.startswith(b"%PDF"):
            found += _pdf_meta_dates(version.raw)
        else:
            found += _html_meta_dates(version.raw)
    return found


def source_date(version: SnapshotVersion) -> SourceDate | None:
    """버전 하나의 업데이트 일자: 원문 일자 → 문서 메타데이터 → 수집 시점 순으로 처음 있는 근거."""
    text = revision_dates(version.lines)
    for row in version.rows or []:
        text += revision_dates([str(row.get("text", ""))])
    if version.edition and (parsed := parse_date(version.edition)):
        text.append((parsed, f"판 날짜 {version.edition}"))
    for basis, found in ((TEXT, text), (METADATA, metadata_dates(version))):
        if found:
            latest = max(found, key=lambda item: item[0])
            return SourceDate(latest[0], basis, latest[1])
    if collected := _iso_prefix(version.collected_at):
        return SourceDate(collected, COLLECTED, f"수집 시각 {version.collected_at}")
    return None
