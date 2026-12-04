"""표 출처의 파이프라인: 판 비교, 대량 삭제 방어, 행 저장, 링크로 새 판 주소 찾기(네트워크 없음)."""

import json

import httpx
from test_contracts import errors

from checker.compare import compare
from checker.normalize import normalize_blocks
from checker.pipeline import analyze, check_source, run
from checker.report import build_report
from checker.store import SnapshotStore, SourceState

LIST_ID = "ncd-controlled-substances-list"
EN_PAGE = "https://www.ncd.mhlw.go.jp/en/application2.html"


def frame_lines(source, parsed):
    return normalize_blocks(parsed.frame, source.ignore, source.strip)[0]


def seed_store(store, source, parsed, url=None):
    """이전 판을 저장해 둔다(2023-08 보관본의 표)."""
    state = SourceState(url=url or source.url, checked_at="2023-08-14T00:00:00Z")
    store.save_version(
        source.id, state, frame_lines(source, parsed), b"%PDF old", "pdf", parsed.rows
    )


def test_new_edition_is_compared_row_by_row(sources, edition, pdf):
    src = sources[LIST_ID]
    old = edition("2023-08")
    outcome = analyze(src, pdf("ncd_list_2024-12-12"), frame_lines(src, old), "x", old.rows)
    assert outcome.status == "changed"
    assert outcome.edition == "2024-12-12"
    counts = {name: len(items) for name, items in outcome.row_changes.items()}
    assert counts == {
        "added": 27,
        "removed": 0,
        "updated": 7,
        "split": 1,
        "merged": 0,
        "possible_renames": 0,
    }
    # 표 밖의 글은 줄 단위로 비교한다: 범례에 아편(O)과 새 법률 이름이 생겼다.
    added = [line for hunk in outcome.hunks for line in hunk["added"]]
    assert any("O=Opium" in line for line in added)
    assert not any("December" in line for line in added)  # 판 날짜는 비교에서 뺀다


def test_same_edition_is_unchanged(sources, edition, pdf):
    src = sources[LIST_ID]
    raw = pdf("ncd_list_2024-12-12")
    current = edition("2024-12")
    outcome = analyze(src, raw, frame_lines(src, current), "different-raw", current.rows)
    assert outcome.status == "noise_only"
    assert outcome.row_changes is None


def test_mass_removal_is_not_trusted(sources, edition, pdf):
    src = sources[LIST_ID]
    current = edition("2024-12")
    fake = [
        {**row, "key": f"{row['key']}-{i}", "aliases": [f"x{i}"]}
        for i, row in enumerate(current.rows)
    ]
    outcome = analyze(
        src, pdf("ncd_list_2024-12-12"), frame_lines(src, current), "", current.rows + fake
    )
    assert outcome.status == "error"
    assert outcome.alerts[0]["type"] == "LAYOUT_CHANGED"
    assert outcome.lines is None  # 이번 판은 저장하지 않는다


def test_rows_are_stored_and_reused_when_not_modified(tmp_path, sources, edition, pdf):
    src = sources[LIST_ID]
    store = SnapshotStore(tmp_path)
    seed_store(store, src, edition("2023-08"))
    replies = iter(
        [
            httpx.Response(200, content=pdf("ncd_list_2024-12-12"), headers={"ETag": '"e1"'}),
            httpx.Response(304),
        ]
    )
    with httpx.Client(transport=httpx.MockTransport(lambda r: next(replies))) as client:
        first = check_source(src, client, store, "2026-12-01T00:00:00Z")
        second = check_source(src, client, store, "2026-12-02T00:00:00Z")
    assert first.status == "changed" and len(first.row_changes["added"]) == 27
    assert (tmp_path / LIST_ID / "history" / "2023-08-14T00-00-00Z.rows.json").exists()
    assert second.status == "not_modified"
    assert len(second.rows) == 356 and second.edition == "2024-12-12"


def test_report_with_table_changes_and_rule_comparison(
    tmp_path, sources, edition, pdf, sample_rules
):
    src = sources[LIST_ID]
    store = SnapshotStore(tmp_path)
    seed_store(store, src, edition("2023-08"))
    with httpx.Client(
        transport=httpx.MockTransport(
            lambda r: httpx.Response(200, content=pdf("ncd_list_2024-12-12"))
        )
    ) as client:
        outcome = check_source(src, client, store, "2026-12-02T00:00:00Z")
    comparison = compare([outcome], sources, sample_rules, "2026-12-02T00:00:00Z")
    report = build_report("2026-12-02T00:00:00Z", [outcome], comparison, sample_rules.release)
    json.dumps(report, ensure_ascii=False)
    assert errors("check-result", report) == []  # 유지보수 실행의 입력 계약에 맞는다
    assert report["base_release"] == "sample-2023-08-14"
    assert report["summary"]["rule_changes"] == 26
    (table,) = report["table_changes"]
    assert table["edition"] == "2024-12-12" and table["counts"]["added"] == 27
    assert "key" not in table["added"][0] and "aliases" not in table["added"][0]
    assert {item["type"] for item in report["needs_review"]} == {"TEXT_CHANGED", "UNCLEAR"}


def en_page(link_href: str) -> bytes:
    return (
        '<html><body><section class="Contents"><p>Bring medicines</p>'
        f'<a href="{link_href}">Controlled Substances List in Japan.(PDF:342KB)</a>'
        "</section></body></html>"
    ).encode()


def run_with_link(tmp_path, sources, pdf, link_href):
    requested = []

    def handler(request):
        requested.append(str(request.url))
        if str(request.url) == EN_PAGE:
            return httpx.Response(200, content=en_page(link_href))
        return httpx.Response(200, content=pdf("ncd_list_2024-12-12"))

    chosen = [sources["ncd-application-en"], sources[LIST_ID]]
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        _, outcomes = run(chosen, client, SnapshotStore(tmp_path), delay=0)
    return requested, outcomes[1]


def test_new_edition_file_is_found_through_the_page_link(tmp_path, sources, pdf):
    new_file = "../dl_data/keitai/controlled_substances_list20270401.pdf"
    requested, outcome = run_with_link(tmp_path, sources, pdf, new_file)
    new_url = "https://www.ncd.mhlw.go.jp/dl_data/keitai/controlled_substances_list20270401.pdf"
    assert requested == [EN_PAGE, new_url]
    assert outcome.fetched_url == new_url
    assert [alert["type"] for alert in outcome.alerts] == ["SOURCE_MOVED"]
    assert outcome.status == "baseline" and len(outcome.rows) == 356


def test_same_link_means_no_alert(tmp_path, sources, pdf):
    current = "../dl_data/keitai/cotrolled_substances_list20241212%20.pdf"
    requested, outcome = run_with_link(tmp_path, sources, pdf, current)
    assert requested[1] == sources[LIST_ID].url
    assert outcome.alerts == []


def test_old_snapshot_without_rows_is_downloaded_again(tmp_path, sources, pdf):
    # 1단계에서 만든 스냅샷(행 없음)이 있으면 서버의 '변경 없음'(304)에 기대지 않고
    # 표를 다시 읽는다.
    src = sources[LIST_ID]
    store = SnapshotStore(tmp_path)
    state = SourceState(url=src.url, etag='"e1"', checked_at="2026-12-01T00:00:00Z")
    store.save_version(src.id, state, ["Controlled Substances List"], b"%PDF old", "pdf")
    seen = []

    def handler(request):
        seen.append(request.headers.get("If-None-Match"))
        return httpx.Response(200, content=pdf("ncd_list_2024-12-12"), headers={"ETag": '"e1"'})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        outcome = check_source(src, client, store, "2026-12-02T00:00:00Z")
    assert seen == [None]
    assert outcome.status == "baseline" and len(outcome.rows) == 356
    assert store.load_rows(src.id) is not None
