"""출처 directory: 출처 ID 하나로 그 출처에 대해 AI가 아는 것을 모두 찾는다(#339).

출처 지식은 세 원본에 나뉘어 있다.
- BE 출처 레코드(`contracts/source/catalog.json`, ADR-0011): 주소, 관할, 형식, 언어, 기관, 스냅샷
- 점검기 `sources.toml`: 수집 설정과 예전 점검기 출처 ID(`[former_ids]`, `[reused_ids]`)
- 규제 지식 레지스트리(`reference/regulation/jurisdictions/<나라>/sources.json`): 규제 영역(`areas`)

`SourceDirectory.resolve(id)`가 이 셋을 `SourceEntry` 하나로 묶어 돌려준다. 예전 점검기 출처 ID로
찾아도 지금 ID의 항목이 나온다. 예전 ID를 담은 기록(점검 결과, 요청의 `source_ids`, Delta 근거,
데모 형식 규칙, 평가 사례)은 읽는 곳(입력 seam)에서 한 번만 `resolve`나 `current_id`를 거치고, 그 뒤
코드는 지금 ID만 본다.

다시 쓰인 ID(`[reused_ids]`, 예: 일문 안내였던 `mhlw-personal-import`가 지금은 영문 안내)는 지금 ID
그대로 읽는다. 예전 점검기가 그 ID의 원문 스냅샷 폴더에 다른 문서를 저장했을 수 있어, 폴더를 가리는
일만은 `checker.store.SnapshotStore` 안에서 `SourceEntry.former_ids`·`reused_id`·`formerly`로 한다.
"""

from __future__ import annotations

import json
import tomllib
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from checker.config import (
    DEFAULT_CATALOG,
    DEFAULT_SOURCES,
    Source,
    SourceRecord,
    load_catalog,
    load_sources,
)

DEFAULT_REFERENCE = Path(__file__).resolve().parents[2] / "reference" / "regulation"


@dataclass(frozen=True)
class SourceEntry:
    """출처 하나에 대해 아는 것. id는 늘 지금 BE 출처 ID다."""

    id: str
    record: SourceRecord  # BE 출처 레코드
    collection: Source | None  # 점검기 수집 설정. 원문 스냅샷을 모으지 않는 출처는 None
    areas: tuple[str, ...]  # 레지스트리의 규제 영역. 레지스트리에 없으면 빈 tuple
    former_ids: tuple[str, ...] = ()  # 이 출처로 옮긴 예전 점검기 출처 ID(`[former_ids]`)
    # 예전 점검기가 이 문서에 쓴, 지금은 다른 출처의 ID(`[reused_ids]`의 값 → 키)
    reused_id: str | None = None
    # 이 ID가 예전 점검기에서 가리킨 다른 문서의 지금 ID(`[reused_ids]`의 키 → 값)
    formerly: str | None = None


class SourceDirectory:
    """BE 출처 목록, 점검기 수집 설정, 규제 지식 레지스트리를 출처 ID 하나로 찾는다."""

    def __init__(
        self, entries: dict[str, SourceEntry], former: dict[str, str], collected: list[Source]
    ) -> None:
        self._entries = entries
        self._former = former
        self._collected = collected

    @classmethod
    def load(
        cls,
        sources: Path = DEFAULT_SOURCES,
        catalog: Path = DEFAULT_CATALOG,
        reference: Path = DEFAULT_REFERENCE,
    ) -> SourceDirectory:
        """세 원본을 읽는다. sources.toml이 BE 출처 목록과 맞지 않으면 ValueError."""
        records = load_catalog(catalog)
        collected = load_sources(sources, records)
        by_id = {s.id: s for s in collected}
        data = tomllib.loads(sources.read_text(encoding="utf-8"))
        former: dict[str, str] = dict(data.get("former_ids", {}))
        reused: dict[str, str] = dict(data.get("reused_ids", {}))
        areas: dict[str, tuple[str, ...]] = {}
        for registry in sorted((reference / "jurisdictions").glob("*/sources.json")):
            for item in json.loads(registry.read_text(encoding="utf-8"))["sources"]:
                areas[item["id"]] = tuple(item["areas"])
        reused_by = {document: reused_id for reused_id, document in reused.items()}
        entries = {
            source_id: SourceEntry(
                id=source_id,
                record=record,
                collection=by_id.get(source_id),
                areas=areas.get(source_id, ()),
                former_ids=tuple(old for old, new in former.items() if new == source_id),
                reused_id=reused_by.get(source_id),
                formerly=reused.get(source_id),
            )
            for source_id, record in records.items()
        }
        return cls(entries, former, collected)

    def current_id(self, source_id: str) -> str:
        """점검기 출처 ID를 담은 기록의 ID → 지금 ID. 예전 ID가 아니면 그대로 둔다.

        다시 쓰인 ID(`[reused_ids]`)는 지금 출처의 ID이므로 그대로 둔다. 모르는 ID도 그대로 둔다.
        """
        return self._former.get(source_id, source_id)

    def resolve(self, source_id: str) -> SourceEntry | None:
        """출처 ID(예전 점검기 출처 ID도 된다) → 지금 ID의 항목. BE 출처 목록에 없으면 None."""
        return self._entries.get(self.current_id(source_id))

    def collected(self) -> list[Source]:
        """원문 스냅샷을 모으는 출처(sources.toml 순서)."""
        return list(self._collected)

    def records(self) -> dict[str, SourceRecord]:
        """BE 출처 목록(ID → 출처 레코드)."""
        return {source_id: entry.record for source_id, entry in self._entries.items()}


@cache
def default_directory() -> SourceDirectory:
    """저장소의 sources.toml, BE 출처 목록, 규제 지식 레지스트리로 만든 directory."""
    return SourceDirectory.load()
