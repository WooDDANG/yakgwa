"""출처 설정(sources.toml) 읽기."""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_SOURCES = Path(__file__).with_name("sources.toml")
TABLE_PARSERS = ("ncd_controlled_substances", "ncd_psychotropic_limits")


@dataclass(frozen=True)
class Discover:
    """다른 출처 페이지의 링크로 이 출처의 현재 주소를 찾는다(파일명에 판 날짜가 있는 PDF)."""

    page: str  # 링크가 있는 출처의 id
    link_text: re.Pattern[str]  # 링크 글자와 맞출 정규식


@dataclass(frozen=True)
class Source:
    id: str
    country: str
    url: str
    kind: str  # "html" 또는 "pdf"
    selectors: tuple[str, ...] = ()
    strip: tuple[re.Pattern[str], ...] = ()  # 줄에서 지울 표시(예: "NEW!")
    ignore: tuple[re.Pattern[str], ...] = ()  # 통째로 뺄 줄(예: 휴일 공지)
    table: str | None = None  # 표 파서 이름(행 단위 비교)
    category_rules: dict[str, str] = field(default_factory=dict)  # 표의 분류 → 규칙 조건 유형
    discover: Discover | None = None


def load_sources(path: Path = DEFAULT_SOURCES) -> list[Source]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    sources = []
    for item in data.get("source", []):
        kind = item["kind"]
        if kind not in ("html", "pdf"):
            raise ValueError(f"{item['id']}: 알 수 없는 kind {kind!r}")
        if kind == "html" and not item.get("selectors"):
            raise ValueError(f"{item['id']}: HTML 출처에는 selectors가 필요하다")
        table = item.get("table")
        if table is not None and table not in TABLE_PARSERS:
            raise ValueError(f"{item['id']}: 알 수 없는 표 파서 {table!r}")
        discover = item.get("discover")
        sources.append(
            Source(
                id=item["id"],
                country=item["country"],
                url=item["url"],
                kind=kind,
                selectors=tuple(item.get("selectors", [])),
                strip=tuple(re.compile(p) for p in item.get("strip", [])),
                ignore=tuple(re.compile(p) for p in item.get("ignore", [])),
                table=table,
                category_rules=dict(item.get("category_rules", {})),
                discover=Discover(discover["page"], re.compile(discover["link_text"]))
                if discover
                else None,
            )
        )
    ids = [s.id for s in sources]
    if len(ids) != len(set(ids)):
        raise ValueError("출처 id가 중복된다")
    for source in sources:
        if source.discover and source.discover.page not in ids[: ids.index(source.id)]:
            raise ValueError(f"{source.id}: discover.page는 이 출처보다 앞에 있는 출처 id여야 한다")
    return sources
