"""점검 대상 출처 읽기: BE 출처 목록(`contracts/source/catalog.json`) + 수집 설정(sources.toml).

출처 레코드(ID, 주소, 관할, 형식, 언어, 기관, 원문 스냅샷)의 원본은 BE다(ADR-0011). BE가
`data/policies/sources/<출처 ID>.json`을 Zod로 검증해 `pnpm run contracts:generate`로
`contracts/source/catalog.json`을 만든다. 점검기의 `sources.toml`은 BE 출처 ID로 출처를
고르고 수집 방식(본문 선택자, 비교에서 뺄 줄, 표 파서, category_rules, 새 판 찾기)만 더한다.
주소·관할·형식은 sources.toml에 적지 않는다. BE 출처 목록에 없는 ID를 쓰면 읽기가 실패한다.

예전 점검기 출처 ID(#324 전)는 sources.toml의 `[former_ids]` 한 곳에서 지금 ID로 옮긴다. 원문 스냅샷
저장소의 폴더, 점검 결과, Delta v2 근거, 유지보수 요청의 `source_ids`처럼 점검기 출처 ID를 담은 예전
기록은 `current_source_id`로 읽는다.

예전 ID가 지금 다른 문서의 점검 출처 ID로 다시 쓰이면(`[reused_ids]`, 예: 일문 안내였던
`mhlw-personal-import`가 지금은 영문 안내) 기록은 지금 ID 그대로 읽고, 원문 스냅샷 폴더만 저장소가
주소로 가린다(`checker.store`).
"""

from __future__ import annotations

import json
import re
import tomllib
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

DEFAULT_SOURCES = Path(__file__).with_name("sources.toml")
DEFAULT_CATALOG = Path(__file__).resolve().parents[2] / "contracts" / "source" / "catalog.json"
TABLE_PARSERS = ("ncd_controlled_substances", "ncd_psychotropic_limits")
# BE 출처 목록이 정하는 필드. sources.toml에 적으면 두 원본이 생기므로 거부한다.
BE_FIELDS = ("url", "country", "jurisdiction", "kind", "language", "authority")
COLLECTION_FIELDS = ("id", "selectors", "strip", "ignore", "table", "category_rules", "discover")


@dataclass(frozen=True)
class SourceRecord:
    """BE 출처 레코드 하나(`urn:yakgwa:contract:source:record`)."""

    id: str
    authority: str
    url: str
    jurisdiction: str | None  # 관할 나라 코드. 국제 참조 자료는 None
    kind: str  # "HTML" 또는 "PDF"
    language: str
    snapshot: dict | None  # 있으면 규정이 근거로 쓸 수 있는 승인된 출처, 없으면 참조 출처

    @property
    def approved(self) -> bool:
        return self.snapshot is not None


@dataclass(frozen=True)
class Discover:
    """다른 출처 페이지의 링크로 이 출처의 현재 주소를 찾는다(파일명에 판 날짜가 있는 PDF)."""

    page: str  # 링크가 있는 출처의 id
    link_text: re.Pattern[str]  # 링크 글자와 맞출 정규식


@dataclass(frozen=True)
class Source:
    id: str  # BE 출처 ID
    country: str  # BE 출처 레코드의 관할
    url: str  # BE 출처 레코드의 주소
    kind: str  # "html" 또는 "pdf"(BE 출처 레코드의 형식)
    selectors: tuple[str, ...] = ()
    strip: tuple[re.Pattern[str], ...] = ()  # 줄에서 지울 표시(예: "NEW!")
    ignore: tuple[re.Pattern[str], ...] = ()  # 통째로 뺄 줄(예: 휴일 공지)
    table: str | None = None  # 표 파서 이름(행 단위 비교)
    category_rules: dict[str, str] = field(default_factory=dict)  # 표의 분류 → 규칙 조건 유형
    discover: Discover | None = None


def load_catalog(path: Path = DEFAULT_CATALOG) -> dict[str, SourceRecord]:
    """BE 출처 목록(ID → 출처 레코드)."""
    data = json.loads(path.read_text(encoding="utf-8"))
    return {item["id"]: SourceRecord(**item) for item in data["sources"]}


def load_sources(
    path: Path = DEFAULT_SOURCES, catalog: dict[str, SourceRecord] | None = None
) -> list[Source]:
    catalog = load_catalog() if catalog is None else catalog
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    sources = []
    for item in data.get("source", []):
        source_id = item["id"]
        record = catalog.get(source_id)
        if record is None:
            raise ValueError(
                f"{source_id}: BE 출처 목록(contracts/source/catalog.json)에 없는 출처 ID"
            )
        if record.jurisdiction is None:
            raise ValueError(f"{source_id}: 관할이 없는 국제 참조 자료는 점검하지 않는다")
        duplicated = [key for key in BE_FIELDS if key in item]
        if duplicated:
            fields = ", ".join(duplicated)
            raise ValueError(
                f"{source_id}: {fields}는 BE 출처 레코드가 정한다. sources.toml에서 뺀다"
            )
        unknown = sorted(set(item) - set(COLLECTION_FIELDS))
        if unknown:
            raise ValueError(f"{source_id}: 알 수 없는 수집 설정 {', '.join(unknown)}")
        kind = record.kind.lower()
        if kind == "html" and not item.get("selectors"):
            raise ValueError(f"{source_id}: HTML 출처에는 selectors가 필요하다")
        table = item.get("table")
        if table is not None and table not in TABLE_PARSERS:
            raise ValueError(f"{source_id}: 알 수 없는 표 파서 {table!r}")
        discover = item.get("discover")
        sources.append(
            Source(
                id=source_id,
                country=record.jurisdiction,
                url=record.url,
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
    _check_former_ids(data.get("former_ids", {}), data.get("reused_ids", {}), set(ids))
    return sources


def _check_former_ids(former: dict[str, str], reused: dict[str, str], current: set[str]) -> None:
    for old, new in former.items():
        if new not in current:
            raise ValueError(f"former_ids.{old}: {new}는 sources.toml의 출처가 아니다")
        if old in current:
            # 예전 ID를 지금 점검 출처가 다시 쓰면 예전 기록이 어느 문서인지 가릴 수 없다.
            # 그런 ID는 reused_ids에 둔다.
            raise ValueError(f"former_ids.{old}: 지금 점검 출처 ID와 겹친다(reused_ids에 둔다)")
    for old, new in reused.items():
        if old not in current or new not in current:
            raise ValueError(f"reused_ids.{old}: {old}와 {new}가 모두 sources.toml의 출처여야 한다")
        if old == new or old in former:
            raise ValueError(f"reused_ids.{old}: 같은 ID나 former_ids의 ID는 둘 수 없다")


@cache
def _id_tables(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    return dict(data.get("former_ids", {})), dict(data.get("reused_ids", {}))


def former_source_ids(path: Path = DEFAULT_SOURCES) -> dict[str, str]:
    """예전 점검기 출처 ID → 지금 BE 출처 ID(sources.toml의 `[former_ids]`)."""
    return dict(_id_tables(path)[0])


def reused_source_ids(path: Path = DEFAULT_SOURCES) -> dict[str, str]:
    """다시 쓰인 ID → 예전 점검기에서 그 ID가 가리킨 문서의 지금 BE 출처 ID(`[reused_ids]`)."""
    return dict(_id_tables(path)[1])


def current_source_id(source_id: str, path: Path = DEFAULT_SOURCES) -> str:
    """점검기 출처 ID를 담은 기록의 ID → 지금 ID. 예전 ID가 아니면 그대로 둔다.

    다시 쓰인 ID(`[reused_ids]`)는 지금 출처의 ID이므로 그대로 둔다.
    """
    return _id_tables(path)[0].get(source_id, source_id)


@cache
def catalog_url(source_id: str) -> str | None:
    """BE 출처 목록의 주소(원문 스냅샷 폴더가 어느 문서인지 가릴 때 쓴다)."""
    record = load_catalog().get(source_id)
    return record.url if record else None
