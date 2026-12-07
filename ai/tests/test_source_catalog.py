"""AI가 쓰는 출처 ID가 모두 BE 출처 ID인지 본다(#324, ADR-0011).

출처 레코드의 원본은 BE(`data/policies/sources/`)이고 AI는 생성물
`contracts/source/catalog.json`을 읽는다.
점검기 수집 설정, Delta v2의 규제 영역 매핑, 데모 형식 규칙이 BE에 없는 출처 ID를 쓰면 실패한다.
예전 점검기 출처 ID는 sources.toml의 `[former_ids]` 한 곳으로만 옮기고, 예전 ID로 만든 원문 스냅샷
폴더와 Delta v2 근거를 그대로 읽는다. 지금 다른 문서의 ID로 다시 쓰인 예전 ID(`[reused_ids]`,
mhlw-personal-import)는 원문 스냅샷 폴더만 주소로 가린다(#334).
"""

import hashlib
import json
from pathlib import Path

import pytest

from checker.config import DEFAULT_CATALOG, DEFAULT_SOURCES, load_catalog, load_sources
from checker.source_directory import default_directory
from checker.store import SnapshotStore, SourceState
from patcher.admission import admit
from patcher.contracts import contract_validator
from researcher.tools import official_hosts

AI = Path(__file__).resolve().parents[1]
FIXTURES = AI.parent / "contracts" / "source" / "fixtures" / "record"
REGISTRY_SOURCES = AI.parent / "reference" / "regulation" / "jurisdictions" / "JP" / "sources.json"
DEMO_RULES = (
    AI / "demo-target" / "data" / "policies" / "jp.json",
    AI / "examples" / "rules-jp-sample.json",
)

COLLECTION = """
[[source]]
id = "{id}"
selectors = ["main"]
{extra}
"""


def write_sources(tmp_path: Path, source_id: str, extra: str = "") -> Path:
    path = tmp_path / "sources.toml"
    path.write_text(COLLECTION.format(id=source_id, extra=extra), encoding="utf-8")
    return path


@pytest.fixture(scope="module")
def catalog():
    return load_catalog()


def test_the_catalog_follows_the_be_source_record_contract():
    validator = contract_validator("source:record")
    data = json.loads(DEFAULT_CATALOG.read_text(encoding="utf-8"))
    assert data["sources"]
    for record in data["sources"]:
        assert list(validator.iter_errors(record)) == [], record["id"]


@pytest.mark.parametrize("kind", ["valid", "invalid"])
def test_source_record_fixtures(kind):
    validator = contract_validator("source:record")
    paths = sorted((FIXTURES / kind).glob("*.json"))
    assert paths
    for path in paths:
        errors = list(validator.iter_errors(json.loads(path.read_text(encoding="utf-8"))))
        assert (errors == []) == (kind == "valid"), path.name


def test_checker_sources_take_url_jurisdiction_and_kind_from_be(catalog):
    for source in load_sources():
        record = catalog[source.id]
        assert (source.url, source.country, source.kind) == (
            record.url,
            record.jurisdiction,
            record.kind.lower(),
        )


def test_a_checker_source_unknown_to_be_fails(tmp_path):
    with pytest.raises(ValueError, match="BE 출처 목록.*에 없는 출처 ID"):
        load_sources(write_sources(tmp_path, "jp-unknown-page"))


def test_the_checker_list_does_not_repeat_be_owned_fields(tmp_path):
    path = write_sources(
        tmp_path, "ncd-application", 'url = "https://www.ncd.mhlw.go.jp/en/x.html"'
    )
    with pytest.raises(ValueError, match="url는 BE 출처 레코드가 정한다"):
        load_sources(path)


def test_international_references_are_not_collected(tmp_path):
    with pytest.raises(ValueError, match="국제 참조 자료"):
        load_sources(write_sources(tmp_path, "incb-travellers"))


def test_every_id_ai_names_is_a_be_source_id(catalog):
    checker_ids = {source.id for source in load_sources()}
    assert checker_ids <= set(catalog)
    # 점검 출처는 모두 규제 지식 레지스트리에 규제 영역이 있다(Delta v2의 regulatoryArea)
    assert all(default_directory().resolve(i).areas for i in checker_ids)
    registry = json.loads(REGISTRY_SOURCES.read_text(encoding="utf-8"))["sources"]
    assert {item["id"] for item in registry} <= set(catalog)
    # 데모 형식 규칙은 예전 점검기 출처 ID로 적혀 있어 옮긴 ID가 점검 출처여야 한다
    for path in DEMO_RULES:
        data = json.loads(path.read_text(encoding="utf-8"))
        rules = data["rules"] if isinstance(data, dict) else data
        for rule in rules:
            current = default_directory().current_id(rule["source_id"])
            assert current in checker_ids, (path.name, rule["rule_id"])


def test_one_url_has_one_be_source_id(catalog):
    urls = [record.url for record in catalog.values()]
    assert len(urls) == len(set(urls))


def test_former_ids_map_onto_current_checker_sources():
    directory = default_directory()
    checker_ids = {source.id for source in directory.collected()}
    former = {old for source_id in checker_ids for old in directory.resolve(source_id).former_ids}
    assert former == {
        "ncd-application-en",
        "ncd-application-jp",
        "ncd-controlled-substances-list",
        "ncd-psychotropic-limits",
    }
    # 예전 ID를 다시 점검 출처로 쓰면 예전 기록이 어느 문서인지 가릴 수 없다
    assert not former & checker_ids
    assert directory.resolve("ncd-controlled-substances-list").id == "ncd-controlled-list"
    assert directory.resolve("ncd-controlled-list").id == "ncd-controlled-list"


def test_the_english_guide_id_is_collected_under_its_own_be_id():
    # 며칠분 규정의 근거인 영문 안내를 BE 출처 ID 그대로 모은다(#334). 예전 점검기에서 일문 안내의
    # ID였던 것은 reused_ids에만 남는다
    directory = default_directory()
    checker_ids = {source.id for source in directory.collected()}
    assert {"mhlw-personal-import", "mhlw-personal-import-ja"} <= checker_ids
    english = directory.resolve("mhlw-personal-import")
    assert (english.id, english.formerly) == ("mhlw-personal-import", "mhlw-personal-import-ja")
    assert directory.resolve("mhlw-personal-import-ja").reused_id == "mhlw-personal-import"
    assert english.former_ids == ()


def test_a_reused_id_must_name_two_checker_sources(tmp_path):
    path = write_sources(
        tmp_path, "ncd-application", '[reused_ids]\n"ncd-application" = "ncd-application-ja"'
    )
    with pytest.raises(ValueError, match="모두 sources.toml의 출처여야 한다"):
        load_sources(path)


def test_a_former_id_reused_by_a_checker_source_fails(tmp_path):
    path = write_sources(
        tmp_path, "ncd-application", '[former_ids]\n"ncd-application" = "ncd-application"'
    )
    with pytest.raises(ValueError, match="지금 점검 출처 ID와 겹친다"):
        load_sources(path, load_catalog())
    path = write_sources(tmp_path, "ncd-application", '[former_ids]\n"old" = "ncd-application-ja"')
    with pytest.raises(ValueError, match="sources.toml의 출처가 아니다"):
        load_sources(path)


def test_the_research_allowlist_is_the_hosts_of_be_country_sources(catalog):
    assert official_hosts(catalog) == {
        "laws.e-gov.go.jp",
        "www.mhlw.go.jp",
        "impconf.mhlw.go.jp",
        "kouseikyoku.mhlw.go.jp",
        "www.ncd.mhlw.go.jp",
        "www.customs.go.jp",
    }


def _save(store: SnapshotStore, source_id: str, lines: list[str]) -> str:
    raw = "\n".join(lines).encode("utf-8")
    sha = hashlib.sha256(raw).hexdigest()
    store.save_version(source_id, SourceState(url="u", raw_sha256=sha), lines, raw, "html")
    return sha


def test_snapshot_folders_of_former_ids_are_still_read(tmp_path):
    # #324 전 점검기가 예전 ID로 만든 폴더
    (tmp_path / "ncd-application-en").mkdir()
    store = SnapshotStore(tmp_path)
    sha = _save(store, "ncd-application", ["Narcotics need a permit."])
    assert (tmp_path / "ncd-application-en" / "latest.txt").exists()
    assert not (tmp_path / "ncd-application").exists()
    for source_id in ("ncd-application", "ncd-application-en"):
        assert store.find_version(source_id, sha).lines == ["Narcotics need a permit."]


def _save_page(store: SnapshotStore, source_id: str, url: str, lines: list[str]) -> str:
    raw = "\n".join(lines).encode("utf-8")
    sha = hashlib.sha256(raw).hexdigest()
    state = SourceState(url=url, raw_sha256=sha, checked_at="2026-01-01T00:00:00Z")
    store.save_version(source_id, state, lines, raw, "html")
    return sha


def _old_japanese_folder(root: Path, catalog) -> str:
    """#324 전 점검기가 mhlw-personal-import ID로 일문 안내를 저장한 폴더."""
    ja_url = catalog["mhlw-personal-import-ja"].url
    old = SnapshotStore(root / "_old")
    sha = _save_page(old, "mhlw-personal-import-ja", ja_url, ["1ヶ月分以内"])
    (root / "_old" / "mhlw-personal-import-ja").rename(root / "mhlw-personal-import")
    return sha


def test_the_old_japanese_folder_is_not_read_as_the_english_guide(tmp_path, catalog):
    ja = _old_japanese_folder(tmp_path, catalog)
    store = SnapshotStore(tmp_path)
    # 일문 안내는 예전 폴더를 그대로 읽고 쓴다
    assert store.load("mhlw-personal-import-ja")[1] == ["1ヶ月分以内"]
    ja_url = catalog["mhlw-personal-import-ja"].url
    ja2 = _save_page(store, "mhlw-personal-import-ja", ja_url, ["2"])
    assert (tmp_path / "mhlw-personal-import" / "latest.txt").read_text(encoding="utf-8") == "2"
    # 영문 안내는 그 폴더를 읽지 않는다(아직 판이 없다). 읽기만으로는 폴더를 옮기지 않는다
    assert store.load("mhlw-personal-import") == (None, None)
    assert store.versions("mhlw-personal-import") == []
    assert not (tmp_path / "mhlw-personal-import-ja").exists()
    # 예전 ID로 일문 안내를 가리킨 근거는 원문 해시로 같은 스냅샷을 찾는다
    assert store.find_version("mhlw-personal-import", ja).lines == ["1ヶ月分以内"]

    # 영문 안내를 처음 저장하면 일문 안내 폴더를 mhlw-personal-import-ja/로 옮긴다
    en_url = catalog["mhlw-personal-import"].url
    en = _save_page(store, "mhlw-personal-import", en_url, ["Up to 1 month supply"])
    assert store.load("mhlw-personal-import")[1] == ["Up to 1 month supply"]
    assert store.load("mhlw-personal-import")[0].url == en_url
    assert store.load("mhlw-personal-import-ja")[1] == ["2"]
    assert (tmp_path / "mhlw-personal-import-ja" / "history").is_dir()  # 일문 안내의 이전 판
    assert store.find_version("mhlw-personal-import-ja", ja).lines == ["1ヶ月分以内"]
    assert store.find_version("mhlw-personal-import", ja2).lines == ["2"]
    assert store.find_version("mhlw-personal-import", en).lines == ["Up to 1 month supply"]
    assert store.find_version("mhlw-personal-import-ja", en) is None


def test_two_japanese_folders_stop_the_english_guide_from_moving_them(tmp_path, catalog):
    _old_japanese_folder(tmp_path, catalog)
    (tmp_path / "mhlw-personal-import-ja").mkdir()
    store = SnapshotStore(tmp_path)
    with pytest.raises(RuntimeError, match="사람이 두 폴더를 정리한다"):
        _save_page(store, "mhlw-personal-import", catalog["mhlw-personal-import"].url, ["x"])
    assert (tmp_path / "mhlw-personal-import" / "latest.txt").read_text(encoding="utf-8") == (
        "1ヶ月分以内"
    )


def test_a_new_store_uses_be_source_ids(tmp_path):
    store = SnapshotStore(tmp_path)
    _save(store, "ncd-application-en", ["x"])
    assert (tmp_path / "ncd-application" / "latest.txt").exists()


def test_delta_v2_evidence_with_a_former_id_still_finds_its_snapshot(tmp_path):
    store = SnapshotStore(tmp_path / "state")
    (tmp_path / "state" / "ncd-application-en").mkdir(parents=True)
    line = "Narcotics need a permit."
    sha = _save(store, "ncd-application", [line])
    delta_file = (
        AI.parent
        / "contracts"
        / "regulation"
        / "fixtures"
        / "delta"
        / "valid"
        / "update-parameter.json"
    )
    delta = json.loads(delta_file.read_text(encoding="utf-8"))
    delta["evidence"] = [
        {
            "sourceId": "ncd-application-en",
            "snapshotSha256": sha,
            "locator": "line:1",
            "excerpt": line,
        }
    ]
    assert admit(delta, store, {}, commit=delta["basePolicyCommit"]).errors == []


def test_default_paths_point_at_the_repository():
    assert DEFAULT_SOURCES.name == "sources.toml"
    assert DEFAULT_CATALOG.parts[-3:] == ("contracts", "source", "catalog.json")
