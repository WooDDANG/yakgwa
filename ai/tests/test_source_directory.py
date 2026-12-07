"""출처 directory(`checker.source_directory`)를 interface로만 본다(#339).

임시 sources.toml, BE 출처 목록, 규제 지식 레지스트리로 directory를 만든다. 실제 저장소 파일은
레지스트리의 규제 영역이 directory에 그대로 오는지 볼 때만 읽는다.
"""

import hashlib
import json
from pathlib import Path

import pytest

from checker.source_directory import DEFAULT_REFERENCE, SourceDirectory, default_directory
from checker.store import SnapshotStore, SourceState
from researcher.tools import ResearchContext, call_tool

EN, JA, LIST = "guide-en", "guide-ja", "controlled-list"
SOURCES_TOML = f"""
[former_ids]
"old-list" = "{LIST}"

[reused_ids]
"{EN}" = "{JA}"

[[source]]
id = "{EN}"
selectors = ["main"]

[[source]]
id = "{JA}"
selectors = ["main"]

[[source]]
id = "{LIST}"
selectors = ["main"]
"""


def _record(source_id: str, snapshot: bool = True) -> dict:
    return {
        "id": source_id,
        "authority": "MHLW",
        "url": f"https://www.mhlw.go.jp/{source_id}.html",
        "jurisdiction": "JP",
        "kind": "HTML",
        "language": "en",
        "snapshot": {"capturedAt": "2026-01-01"} if snapshot else None,
    }


@pytest.fixture
def directory(tmp_path: Path) -> SourceDirectory:
    sources = tmp_path / "sources.toml"
    sources.write_text(SOURCES_TOML, encoding="utf-8")
    catalog = tmp_path / "catalog.json"
    records = [_record(EN), _record(JA), _record(LIST), _record("act", snapshot=False)]
    catalog.write_text(json.dumps({"sources": records}), encoding="utf-8")
    registry = tmp_path / "reference" / "jurisdictions" / "JP" / "sources.json"
    registry.parent.mkdir(parents=True)
    areas = {EN: ["PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"], LIST: ["CONTROLLED_SUBSTANCE"]}
    registry.write_text(
        json.dumps({"sources": [{"id": key, "areas": value} for key, value in areas.items()]}),
        encoding="utf-8",
    )
    return SourceDirectory.load(sources, catalog, tmp_path / "reference")


def test_one_entry_joins_the_record_the_collection_and_the_areas(directory):
    entry = directory.resolve(LIST)
    assert entry.id == LIST
    assert entry.record.url == "https://www.mhlw.go.jp/controlled-list.html"
    assert entry.collection.selectors == ("main",)
    assert entry.areas == ("CONTROLLED_SUBSTANCE",)
    assert [source.id for source in directory.collected()] == [EN, JA, LIST]


def test_a_former_id_resolves_to_the_current_entry(directory):
    assert directory.current_id("old-list") == LIST
    assert directory.resolve("old-list") == directory.resolve(LIST)
    assert directory.resolve(LIST).former_ids == ("old-list",)


def test_a_reused_id_keeps_its_current_meaning(directory):
    english = directory.resolve(EN)
    assert (english.id, english.formerly) == (EN, JA)
    assert directory.resolve(JA).reused_id == EN


def test_a_reference_only_source_has_no_collection_and_an_unknown_id_has_no_entry(directory):
    entry = directory.resolve("act")
    assert entry.collection is None
    assert entry.areas == ()
    assert not entry.record.approved
    assert directory.resolve("nope") is None
    assert directory.current_id("nope") == "nope"


def test_research_tools_read_a_former_id_as_the_current_source(tmp_path, directory):
    # 예전 ID를 정규화하지 않아 UNKNOWN_SOURCE가 나던 버그(#339)
    store = SnapshotStore(tmp_path / "snapshots", directory)
    raw = b"Narcotics need a permit."
    sha = hashlib.sha256(raw).hexdigest()
    state = SourceState(url=directory.resolve(LIST).record.url, raw_sha256=sha)
    store.save_version(LIST, state, [raw.decode()], raw, "html")
    ctx = ResearchContext("0" * 40, store=store, sources=directory)
    result = call_tool(ctx, "get_document", {"sourceId": "old-list"})
    assert result["ok"], result
    assert result["output"]["sourceId"] == LIST
    assert result["output"]["lines"] == [{"n": 1, "text": "Narcotics need a permit."}]


def test_regulatory_areas_come_from_the_registry():
    registry = DEFAULT_REFERENCE / "jurisdictions" / "JP" / "sources.json"
    items = json.loads(registry.read_text(encoding="utf-8"))["sources"]
    directory = default_directory()
    for item in items:
        assert directory.resolve(item["id"]).areas == tuple(item["areas"]), item["id"]
    assert set(directory.resolve("mhlw-personal-import").areas) == {
        "PHARMACEUTICAL",
        "CONTROLLED_SUBSTANCE",
    }
