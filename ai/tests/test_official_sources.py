"""공식 출처 점검 입력(official_sources)으로 수집부터 수정안·변경 보고서까지 한 실행(#291).

네트워크·Docker·LLM 키 없이 돈다. 공식 출처는 가짜 HTTP 응답으로 보관본 원문(tests/fixtures/pages)을
주고, LLM은 정해 둔 답을 주는 가짜 모델(응답 캐시 포함), 검증 샌드박스는 대역(Recorder)이다. 정책
원본은 저장소의 data/policies/를 임시 Git 저장소에 복사한 사본이다(저장소는 읽기만 한다).
"""

import json
import subprocess

import httpx
import pytest
from fastapi.testclient import TestClient
from test_api import HEADERS, TOKEN
from test_contracts import errors
from test_delta_apply import Recorder, git
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_triage import fake_model, item

from api import worker
from api.app import create_app
from api.runs import RunManager
from checker import fetch as fetch_module
from checker.config import load_sources
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from patcher import official
from patcher.backend import BackendHarness

MHLW = "mhlw-personal-import-ja"
EN = "ncd-application"
SOURCES = {s.id: s for s in load_sources()}


class Inline:
    """유지보수 실행을 그 자리에서 하고 끝난 프로세스."""

    def __init__(self, folder, make_backend, make_collector):
        worker.run(folder, make_backend, make_collector)

    def poll(self):
        return 0

    def kill(self):
        pass


class Site:
    """가짜 공식 사이트: 출처 주소마다 차례로 줄 응답(보관본 원문 이름이나 HTTP 상태 코드)."""

    def __init__(self, page):
        self.page = page
        self.queue: dict[str, list] = {}
        self.requests: list[str] = []

    def serve(self, source_id, *answers):
        self.queue.setdefault(SOURCES[source_id].url, []).extend(answers)

    def handler(self, request):
        url = str(request.url)
        self.requests.append(url)
        answer = self.queue[url].pop(0)
        if isinstance(answer, int):
            return httpx.Response(answer)
        return httpx.Response(200, content=self.page(answer))


@pytest.fixture
def snapshots(tmp_path) -> SnapshotStore:
    return SnapshotStore(tmp_path / "state")


@pytest.fixture(autouse=True)
def no_backoff(monkeypatch):
    monkeypatch.setattr(fetch_module.time, "sleep", lambda seconds: None)


def client_for(tmp_path, root, store, site, llm=None):
    sandbox = Recorder()

    def make_backend(run_id, on_stage):
        return BackendHarness(sandbox, store, root, on_stage=on_stage, log=lambda _: None)

    def make_collector(sources, options, emit, resources):
        http = resources.enter_context(httpx.Client(transport=httpx.MockTransport(site.handler)))

        def collect(policy_root):
            collected = official.collect(
                sources,
                fetch_client=http,
                store=store,
                policy_root=policy_root,
                llm_client=llm,
                llm_reason="시험: LLM 없음",
                emit=emit,
                delay=0,
            )
            return collected.report, collected.snapshots, collected.source_checks

        return collect

    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: Inline(folder, make_backend, make_collector),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    return TestClient(create_app(manager, TOKEN, watch=False)), sandbox


def start(client, *source_ids, **fields) -> dict:
    body = {
        "purpose": "operation",
        "input": {"kind": "official_sources", "source_ids": list(source_ids)},
        **fields,
    }
    response = client.post("/runs", json=body, headers=HEADERS)
    assert response.status_code == 202, response.text
    return client.get(f"/runs/{response.json()['run_id']}", headers=HEADERS).json()


def messages(run) -> list[str]:
    return [e["message_ko"] for e in run["events"] if e["stage"] == "CHECKING_SOURCES"]


def check_result(tmp_path, run) -> dict:
    path = tmp_path / "runs" / run["run_id"] / run["run_id"] / "logs" / "check-result.json"
    return json.loads(path.read_text(encoding="utf-8"))


def untouched(root) -> bool:
    return git(root, "status", "--porcelain") == ""


# AI01: HTML 문구·레이아웃만 바뀐 스냅샷 쌍 ------------------------------------------------------
def test_layout_only_snapshot_pair_ends_with_no_change(tmp_path, repo, snapshots, page):
    root, base = repo
    site = Site(page)
    site.serve(MHLW, "mhlw_tp_2022-12-03", "mhlw_tp_2023-02-18")
    client, sandbox = client_for(tmp_path, root, snapshots, site)

    first = start(client, MHLW)  # 처음 점검: 기준 스냅샷만 저장한다
    assert (first["status"], first["result"]) == ("DONE", "NO_CHANGE")
    run = start(client, MHLW)
    assert errors("maintenance-run", run) == []
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "NO_CHANGE", False)
    assert (run["input_kind"], run["target"], run["base_commit"]) == (
        "official_sources",
        "backend",
        base,
    )
    assert run["delta_results"] == []
    assert any("레이아웃만 바뀜" in m for m in messages(run))
    report = check_result(tmp_path, run)
    assert errors("check-result", report) == []
    assert (report["noise_ignored"], report["changes"], report["needs_review"]) == (1, [], [])
    # 수정안이 없고 정책 파일(작업 트리)을 바꾸지 않았고 샌드박스도 부르지 않았다
    assert client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).status_code == 404
    assert untouched(root) and git(root, "rev-parse", "HEAD") == base and sandbox.calls == []
    text = client.get(f"/runs/{run['run_id']}/report", headers=HEADERS).text
    assert "## 공식 출처 점검" in text and MHLW in text


def test_a_no_change_run_leaves_the_list_of_checked_sources_in_the_report(
    tmp_path, repo, snapshots, page
):
    root, _ = repo
    site = Site(page)
    site.serve(MHLW, "mhlw_tp_2022-12-03", "mhlw_tp_2022-12-03")
    site.serve(EN, "ncd_en_2025-03-13", "ncd_en_2025-03-13")
    client, sandbox = client_for(tmp_path, root, snapshots, site)

    start(client, MHLW, EN)
    run = start(client, MHLW, EN)  # 두 출처 모두 그대로
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "NO_CHANGE", False)
    assert run["delta_results"] == [] and sandbox.calls == []
    report = check_result(tmp_path, run)
    assert (report["sources_checked"], report["changes"], report["needs_review"]) == (2, [], [])
    text = client.get(f"/runs/{run['run_id']}/report", headers=HEADERS).text
    assert "## 공식 출처 점검" in text and MHLW in text and EN in text


def test_a_no_change_run_serves_a_source_check_for_every_checked_source(
    tmp_path, repo, snapshots, page
):
    root, _ = repo
    site = Site(page)
    site.serve(MHLW, "mhlw_tp_2022-12-03", "mhlw_tp_2022-12-03")
    site.serve(EN, "ncd_en_2025-03-13", "ncd_en_2025-03-13")
    client, _ = client_for(tmp_path, root, snapshots, site)

    start(client, MHLW, EN)
    run = start(client, MHLW, EN)
    served = client.get(f"/runs/{run['run_id']}/source-checks", headers=HEADERS)

    assert served.status_code == 200
    body = served.json()
    assert errors("source-check-summary", body) == []
    assert body["run_id"] == run["run_id"]
    assert {(s["source_id"], s["status"], s["findings"] == []) for s in body["sources"]} == {
        (MHLW, "unchanged", True),
        (EN, "unchanged", True),
    }
    # 변경이 없던 출처는 이전·현재 원문 해시가 같다
    assert all(s["previous_hash"] == s["current_hash"] != None for s in body["sources"])  # noqa: E711


def test_reworded_sentence_dismissed_by_the_model_ends_with_no_change(
    tmp_path, repo, snapshots, page
):
    root, _ = repo
    site = Site(page)
    site.serve(EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    answer = item(
        1, "WORDING_ONLY", "If there are not 14days until your arrival date, please contact us."
    )
    llm, asked = fake_model(tmp_path, {EN: [answer]})
    client, _ = client_for(tmp_path, root, snapshots, site, llm)

    start(client, EN)
    run = start(client, EN)
    assert (run["status"], run["result"]) == ("DONE", "NO_CHANGE")
    assert asked[0] == EN  # 분류 호출. 그 뒤의 호출은 출처 점검 번역이다
    assert [(i["status"], i["route"]) for i in run["delta_results"]] == [("NO_CHANGE", "NONE")]
    assert any("LLM으로 분류" in m for m in messages(run))
    assert len(check_result(tmp_path, run)["llm_dismissed"]) == 1
    assert untouched(root)


# 부분 수집 실패·재시도·오류 -----------------------------------------------------------------------
def test_a_source_that_fails_after_retry_goes_to_people(tmp_path, repo, snapshots, page):
    root, _ = repo
    site = Site(page)
    site.serve(MHLW, "mhlw_tp_2022-12-03", "mhlw_tp_2023-02-18")
    site.serve(EN, "ncd_en_2025-03-13", 503, 503)
    client, _ = client_for(tmp_path, root, snapshots, site)

    start(client, MHLW, EN)
    run = start(client, MHLW, EN)
    assert errors("maintenance-run", run) == []
    # 실행 전체가 통과로 끝나지 않는다: 수집하지 못한 출처가 사람 확인 필요 항목이 된다
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "ESCALATED", False)
    [failed] = run["delta_results"]
    assert (failed["id"], failed["status"], failed["route"]) == (
        "check_result/source_alerts/0",
        "ESCALATED",
        "ESCALATE",
    )
    assert EN in failed["reasons"][0] and "FETCH_FAILED" in failed["reasons"][0]
    events = messages(run)
    assert f"공식 출처 {EN}: 내려받기를 1번 재시도했다" in events
    assert any(m.startswith(f"공식 출처 {EN}: 수집하지 못했다") for m in events)
    assert any(m.startswith(f"일부 공식 출처를 수집하지 못했다({EN})") for m in events)
    assert site.requests.count(SOURCES[EN].url) == 3  # 첫 점검 1번 + 실패한 점검 2번
    # 수집하지 못한 출처의 이전 스냅샷은 그대로 남는다
    assert snapshots.load(EN)[0] is not None
    text = client.get(f"/runs/{run['run_id']}/report", headers=HEADERS).text
    assert "사람 확인 필요" in text and EN in text
    assert untouched(root)


def test_when_no_source_can_be_collected_the_run_is_an_error(tmp_path, repo, snapshots, page):
    root, _ = repo
    site = Site(page)
    site.serve(MHLW, 404)
    client, _ = client_for(tmp_path, root, snapshots, site)
    run = start(client, MHLW)
    assert errors("maintenance-run", run) == []
    assert run["status"] == "ERROR" and "하나도 수집하지 못했다" in run["error"]
    assert any("수집하지 못했다" in m for m in messages(run))
    assert untouched(root)


def test_without_a_model_a_text_change_goes_to_people(tmp_path, repo, snapshots, page):
    root, _ = repo
    site = Site(page)
    site.serve(EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    client, _ = client_for(tmp_path, root, snapshots, site)
    start(client, EN)
    run = start(client, EN)
    assert (run["status"], run["result"]) == ("DONE", "ESCALATED")
    assert [i["id"] for i in run["delta_results"]] == ["check_result/needs_review/0"]
    assert any("LLM 없음" in m for m in messages(run))


# 중단 ------------------------------------------------------------------------------------------
def test_a_stopped_run_leaves_a_stop_event(tmp_path, repo, snapshots):
    root, _ = repo
    folder = tmp_path / "run-stop"
    folder.mkdir()
    request = {"purpose": "operation", "input": {"kind": "official_sources"}}
    (folder / "request.json").write_text(json.dumps(request), encoding="utf-8")

    def make_backend(run_id, on_stage):
        return BackendHarness(Recorder(), snapshots, root, on_stage=on_stage, log=lambda _: None)

    def make_collector(sources, options, emit, resources):
        def collect(policy_root):
            emit("CHECKING_SOURCES", f"공식 출처 {len(sources)}곳을 수집한다")
            raise worker.Stopped

        return collect

    with pytest.raises(worker.Stopped):
        worker.run(folder, make_backend, make_collector)
    lines = (folder / "events.jsonl").read_text(encoding="utf-8").splitlines()
    last = json.loads(lines[-1])
    assert last["stage"] == "CHECKING_SOURCES" and "중단" in last["message_ko"]
    assert not (folder / "result.json").exists()  # 결과는 실행 API가 적는다
    assert (
        subprocess.run(
            ["git", "-C", str(root), "status", "--porcelain"], capture_output=True, text=True
        ).stdout
        == ""
    )


def test_source_ids_are_checked_against_the_checker_sources():
    directory = default_directory()
    assert [s.id for s in official.select_sources(directory, [EN, EN])] == [EN]
    assert len(official.select_sources(directory, None)) == len(SOURCES)
    with pytest.raises(ValueError, match="nope"):
        official.select_sources(directory, ["nope"])


@pytest.mark.parametrize(
    "official_input",
    [
        {"kind": "official_sources", "sources": [{"id": "x", "url": "https://example.com/"}]},
        {"kind": "official_sources", "urls": ["https://example.com/"]},
        {"kind": "official_sources", "url": "https://example.com/"},
    ],
)
def test_the_request_cannot_change_which_official_sources_are_checked(tmp_path, official_input):
    started = []
    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: started.append(folder),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    client = TestClient(create_app(manager, TOKEN, watch=False))
    body = {"purpose": "operation", "input": official_input}
    assert errors("patch-request", body)
    response = client.post("/runs", json=body, headers=HEADERS)
    assert response.status_code == 422
    assert started == []  # 점검기를 돌리기 전에 거절한다
