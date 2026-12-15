"""수집 단계: 가짜 HTTP 응답으로 304·404·주소 이동·본문 변경 처리를 확인한다(네트워크 없음)."""

import json
from types import SimpleNamespace

import httpx
import pytest
from test_contracts import errors

from checker.config import Source
from checker.pipeline import check_source
from checker.report import build_report
from checker.source_checks import translate
from checker.store import SnapshotStore

SRC = Source(
    id="demo",
    country="JP",
    url="https://example.go.jp/rules.html",
    kind="html",
    selectors=("main",),
)


def html(*paragraphs: str) -> bytes:
    body = "".join(f"<p>{p}</p>" for p in paragraphs)
    return f"<html><body><nav>menu</nav><main>{body}</main></body></html>".encode()


def client_for(handler):
    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


def test_baseline_then_not_modified_then_change(tmp_path):
    store = SnapshotStore(tmp_path)
    pages = iter(
        [
            httpx.Response(200, content=html("1 month", "2 months"), headers={"ETag": '"v1"'}),
            httpx.Response(304),
            httpx.Response(200, content=html("1 month", "3 months"), headers={"ETag": '"v2"'}),
        ]
    )
    seen_headers = []

    def handler(request):
        seen_headers.append(request.headers.get("If-None-Match"))
        return next(pages)

    with client_for(handler) as client:
        first = check_source(SRC, client, store, "2026-12-01T00:00:00Z")
        second = check_source(SRC, client, store, "2026-12-02T00:00:00Z")
        third = check_source(SRC, client, store, "2026-12-03T00:00:00Z")

    assert first.status == "baseline"
    assert second.status == "not_modified"
    assert seen_headers == [None, '"v1"', '"v1"']  # 조건부 요청
    assert third.status == "changed"
    assert third.hunks[0]["removed"] == ["2 months"] and third.hunks[0]["added"] == ["3 months"]
    assert "menu" not in (tmp_path / "demo" / "latest.txt").read_text()
    assert len(list((tmp_path / "demo" / "history").glob("*.txt"))) == 1


def test_missing_page_is_reported_and_snapshot_kept(tmp_path):
    store = SnapshotStore(tmp_path)
    with client_for(lambda r: httpx.Response(200, content=html("rule"))) as client:
        check_source(SRC, client, store, "2026-12-01T00:00:00Z")
    with client_for(lambda r: httpx.Response(404)) as client:
        outcome = check_source(SRC, client, store, "2026-12-02T00:00:00Z")
    assert outcome.alerts[0]["type"] == "SOURCE_MISSING"
    assert (tmp_path / "demo" / "latest.txt").read_text() == "rule"


def test_redirect_is_reported_as_moved(tmp_path):
    def handler(request):
        if request.url.path == "/rules.html":
            return httpx.Response(301, headers={"Location": "https://example.go.jp/new/rules.html"})
        return httpx.Response(200, content=html("rule"))

    with client_for(handler) as client:
        outcome = check_source(SRC, client, SnapshotStore(tmp_path), "2026-12-01T00:00:00Z")
    assert [a["type"] for a in outcome.alerts] == ["SOURCE_MOVED"]


def test_report_shape(tmp_path):
    with client_for(lambda r: httpx.Response(200, content=html("rule"))) as client:
        outcome = check_source(SRC, client, SnapshotStore(tmp_path), "2026-12-01T00:00:00Z")
    report = build_report("2026-12-01T00:00:00Z", [outcome])
    json.dumps(report)  # JSON으로 직렬화할 수 있어야 한다
    assert errors("check-result", report) == []  # 유지보수 실행의 입력 계약에 맞는다
    assert report["summary"]["baseline"] == 1
    assert set(report) >= {"changes", "needs_review", "source_alerts", "noise_ignored", "llm_calls"}


@pytest.mark.parametrize(
    ("title", "kept"),
    [
        ("휴대 한도가 2개월에서 1개월로 줄었다", True),
        ("1개월 한도 신설", False),
        ("기존에 없던 30일 한도", False),
        ("허가 규정 삭제", False),
    ],
)
def test_the_model_title_must_follow_the_confirmed_change_kind(title, kept):
    prompts = []

    class Model:
        def complete_json(self, messages, name, schema):
            prompts.append(messages[1]["content"])
            summaries = [{"source_id": "demo", "ko": title}]
            return SimpleNamespace(
                data={"translations": [], "summaries": summaries, "title": title}
            )

    finding = {"previous_text": "2 months", "current_text": "1 month"}
    sources = [{"source_id": "demo", "findings": [finding]}]
    change = {"op": "UPDATE", "source_id": "demo", "rule_id": "r:*", "field": "value"}
    report = {"changes": [{**change, "old": 60, "new": 30}]}
    assert translate(sources, Model(), report) == (title if kept else None)
    assert sources[0]["summary_ko"] == (title if kept else None)
    assert "Confirmed CHANGED (existing rule) r:* value: before 60 -> after 30" in prompts[0]
