"""출처 문서의 업데이트 일자와 Delta v2 시행일(#325).

원문 일자 → 문서 메타데이터 → 수집 시점 순으로 업데이트 일자를 찾고, 근거가 여럿이면 가장 늦은
일자를 시행일로 쓴다. 보관본(tests/fixtures)으로 실제 문서에서 엉뚱한 날짜를 읽지 않는지 본다.
원문 스냅샷 저장소의 값은 시험용이며 실제 규정이 아니다.
"""

import pytest
from test_delta_v2 import COLLECTED_AT, PAGE_URL, save, with_evidence
from test_delta_v2 import store as store  # noqa: F401 - pytest fixture

from checker.pipeline import analyze
from checker.revision import revision_dates, source_date
from checker.store import SnapshotStore, SnapshotVersion
from patcher.delta_v2 import check_delta, resolve_effective_date


# 원문 일자 -----------------------------------------------------------------------
@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("最終更新日：２０２４年４月１日", "2024-04-01"),
        ("令和6年4月1日改正", "2024-04-01"),
        ("（令和元年10月1日更新）", "2019-10-01"),
        ("平成31年3月29日 最終改正", "2019-03-29"),
        ("更新日 2023/03/15", "2023-03-15"),
        ("Last updated: 12 December 2024", "2024-12-12"),
        ("Last Updated on March 5th, 2025", "2025-03-05"),
        ("Revised: 2025-01-20", "2025-01-20"),
        ("Updated 7. Aug. 2020", "2020-08-07"),
        ("May 11, 2025 updated", "2025-05-11"),
    ],
)
def test_revision_dates_in_japanese_and_english(line, expected):
    assert [date for date, _ in revision_dates([line])] == [expected]


@pytest.mark.parametrize(
    "line",
    [
        # 개정·갱신을 뜻하는 말이 날짜에 붙지 않은 글(보관본의 실제 문장)
        "医薬品医療機器等法の改正に伴い、これまで薬監証明を取得して輸入を行っていたものについては、"
        "令和2年9月1日以降、薬監証明に代えて輸入確認証を取得していただくことになりました。",
        "※覚醒剤原料の携帯輸入（輸出）許可の制度は、令和２年４月１日から始まります。",
        "労働者派遣法の改正",
        "Our offices will be closed from December 28, 2024 to January 5, 2025.",
        "最終更新日：2024年2月30日",  # 없는 날짜
    ],
)
def test_dates_without_a_revision_word_are_not_revision_dates(line):
    assert revision_dates([line]) == []


def test_the_latest_revision_date_in_a_document_is_used():
    version = SnapshotVersion(
        ["制定 平成30年4月1日", "令和2年4月1日改正", "最終改正 令和5年10月1日", "本文"], None
    )
    dated = source_date(version)
    assert (dated.date, dated.basis) == ("2023-10-01", "SOURCE_TEXT_DATE")
    assert "令和5年10月1日" in dated.detail


# 보관본 ------------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("name", "source_id"),
    [
        ("mhlw_tp_2023-02-18", "mhlw-personal-import-ja"),
        ("ncd_jp_shinsei5_2020-03-30", "ncd-application-ja"),
        ("ncd_en_2025-05-11", "ncd-application"),
    ],
)
def test_recorded_pages_without_a_revision_date_fall_back_to_metadata(
    sources, page, name, source_id
):
    """보관본 본문에는 개정·갱신 일자가 없다: 문서 메타데이터, 그것도 없으면 수집 시점을 쓴다."""
    raw = page(name)
    outcome = analyze(sources[source_id], raw, None)
    assert revision_dates(outcome.lines) == []
    version = SnapshotVersion(outcome.lines, None, raw=raw, ext="html", collected_at=COLLECTED_AT)
    assert source_date(version).basis == "SNAPSHOT_COLLECTED_DATE"
    version.last_modified = "Sat, 18 Feb 2023 03:00:00 GMT"
    dated = source_date(version)
    assert (dated.date, dated.basis) == ("2023-02-18", "SOURCE_METADATA_DATE")
    assert "Last-Modified" in dated.detail


def test_recorded_list_pdf_uses_its_edition_date_over_pdf_metadata(sources, pdf):
    """통제 성분 목록 PDF: 표의 판 날짜(2024-12-12)가 PDF ModDate(2024-12-11)보다 앞선 근거다."""
    raw = pdf("ncd_list_2024-12-12")
    outcome = analyze(sources["ncd-controlled-list"], raw, None)
    version = SnapshotVersion(
        outcome.lines, outcome.rows, raw=raw, ext="pdf", edition=outcome.edition
    )
    dated = source_date(version)
    assert (dated.date, dated.basis) == ("2024-12-12", "SOURCE_TEXT_DATE")
    version.edition = None
    dated = source_date(version)
    assert (dated.date, dated.basis) == ("2024-12-11", "SOURCE_METADATA_DATE")
    assert "ModDate" in dated.detail


def test_html_meta_modified_time_is_metadata():
    raw = b'<html><head><meta property="article:modified_time" content="2025-03-13T09:00:00+09:00">'
    dated = source_date(SnapshotVersion(["본문"], None, raw=raw, ext="html"))
    assert (dated.date, dated.basis) == ("2025-03-13", "SOURCE_METADATA_DATE")


# 저장소: 옮긴 버전의 문서 정보 -------------------------------------------------------
def test_history_keeps_the_metadata_of_new_snapshots(tmp_path):
    store = SnapshotStore(tmp_path / "state")
    old = save(
        store,
        "ncd-application",
        PAGE_URL,
        ["첫 판"],
        at="2026-01-01T00:00:00Z",
        last_modified="Tue, 30 Dec 2025 00:00:00 GMT",
    )
    save(store, "ncd-application", PAGE_URL, ["둘째 판"], at="2026-02-01T00:00:00Z")
    version = store.find_version("ncd-application", old)
    assert (version.last_modified, version.collected_at) == (
        "Tue, 30 Dec 2025 00:00:00 GMT",
        "2026-01-01T00:00:00Z",
    )
    assert source_date(version).date == "2025-12-30"
    # 옮긴 버전의 정보 파일은 버전 목록에 끼지 않는다
    assert [v["rawSha256"] for v in store.versions("ncd-application")][0] == old
    assert len(store.versions("ncd-application")) == 2


def test_old_history_without_metadata_uses_the_stamp_as_collection_time(tmp_path):
    """#325 전에 옮긴 버전(정보 파일 없음)도 읽는다: 수집 시점은 파일 이름의 시각이다."""
    store = SnapshotStore(tmp_path / "state")
    old = save(store, "ncd-application", PAGE_URL, ["첫 판"], at="2026-01-01T00:00:00Z")
    save(store, "ncd-application", PAGE_URL, ["둘째 판"], at="2026-02-01T00:00:00Z")
    (
        tmp_path / "state" / "ncd-application" / "history" / "2026-01-01T00-00-00Z.state.json"
    ).unlink()
    version = store.find_version("ncd-application", old)
    assert version.lines == ["첫 판"] and version.last_modified is None
    dated = source_date(version)
    assert (dated.date, dated.basis) == ("2026-01-01", "SNAPSHOT_COLLECTED_DATE")


# Delta v2의 시행일 -----------------------------------------------------------------
def test_the_latest_date_among_evidence_is_the_effective_date(store):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta.update(hypothetical=False, effectiveDateStatus="UNKNOWN", effectiveDate=None)
    newer = save(
        store,
        "ncd-psychotropics-list",
        PAGE_URL,
        ["最終更新日：2027年1月15日"],
        at="2026-12-05T00:00:00Z",
    )
    delta["evidence"].append(
        {
            "sourceId": "ncd-psychotropics-list",
            "snapshotSha256": newer,
            "locator": "line:1",
            "excerpt": "最終更新日",
        }
    )
    notes = resolve_effective_date(delta, store)
    assert (delta["effectiveDateStatus"], delta["effectiveDate"]) == (
        "SOURCE_TEXT_DATE",
        "2027-01-15",
    )
    reason = delta["effectiveDateReason"]
    assert "ncd-psychotropics-list" in reason and "最終更新日" in reason
    assert f"ncd-application {COLLECTED_AT[:10]}(수집 시점)" in reason
    assert notes == [
        "시행일 UNKNOWN을 근거 출처 문서의 업데이트 일자 2027-01-15로 정했다",
        # 새 규정의 후보 effectiveFrom도 같은 일자로 맞춘다(#326)
        "후보 규정의 effectiveFrom 2027-01-01을 시행일 2027-01-15로 맞췄다",
    ]
    assert delta["proposedChanges"][0]["after"]["effectiveFrom"] == "2027-01-15"
    check = check_delta(delta, store)
    assert check.errors == [] and check.approvable


def test_confirmed_dates_are_kept_unless_forced(store):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta.update(effectiveDateStatus="CONFIRMED", effectiveDate="2030-01-01")
    assert resolve_effective_date(delta, store) == []
    assert delta["effectiveDate"] == "2030-01-01"
    resolve_effective_date(delta, store, force=True)
    assert (delta["effectiveDateStatus"], delta["effectiveDate"]) == (
        "SNAPSHOT_COLLECTED_DATE",
        COLLECTED_AT[:10],
    )


@pytest.mark.parametrize(
    ("change", "error"),
    [
        ({"effectiveDate": "2030-01-01"}, "effectiveDate: 근거 출처 문서의 업데이트 일자는"),
        ({"effectiveDateStatus": "SOURCE_TEXT_DATE"}, "effectiveDate: 근거 출처 문서의"),
        ({}, "effectiveDateReason: 근거로 정한 시행일에는 사유를"),
    ],
)
def test_a_source_date_must_match_the_source(store, change, error):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta.update(effectiveDateStatus="UNKNOWN", effectiveDate=None)
    resolve_effective_date(delta, store)
    if change:
        delta.update(change)
    else:
        del delta["effectiveDateReason"]
    check = check_delta(delta, store)
    assert any(e.startswith(error) for e in check.errors), check.errors
    assert not check.approvable
