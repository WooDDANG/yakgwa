"""요청으로 고르는 보관본 재생 사례(`input.replay_case`).

재생을 허용한 서버(`YAKGWA_ALLOW_REPLAY=1`)의 시연 요청만 사례를 고를 수 있고, 한 실행이 기준 판을
심은 뒤 새 판을 비교한다. 스냅샷은 실행 폴더 안에만 쓴다. 네트워크·Docker·LLM 키 없이 돈다.
"""

import hashlib
import json
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from test_api import HEADERS, TOKEN
from test_contracts import errors
from test_delta_apply import Recorder
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_english_import_guide import OTHER_DRUGS
from test_replay_run import FakeModel, Inline, _git_status, _tree
from test_triage import item

from api import worker
from api.app import create_app
from api.planning import InputError, plan_request
from api.runs import RunManager
from checker.replay import OverlayTransport
from checker.replay_cases import default_cases, load_cases
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from patcher.backend import BackendHarness
from patcher.runconfig import (
    ALLOW_REPLAY_ENV,
    COLLECT_MODE_ENV,
    REPLAY_DIR_ENV,
    SNAPSHOT_DIR_ENV,
    ConfigError,
    RunConfig,
)

CASE = "mhlw-other-1-month"
REAL_REPO = Path(worker.REPO)


def replay_request(case: str = CASE, **extra) -> dict:
    body = {"purpose": "demo", "input": {"kind": "official_sources", "replay_case": case}}
    body["input"].update(extra)
    return body


# 사례 목록


def test_every_case_replays_a_collected_source_with_two_different_archived_pages():
    collected = {source.id for source in default_directory().collected()}
    cases = default_cases()
    assert CASE in cases
    for case in cases.values():
        assert case.source in collected, case.id
        assert case.before.is_file() and case.after.is_file(), case.id
        assert case.before.read_bytes() != case.after.read_bytes(), case.id
        assert errors("patch-request", replay_request(case.id)) == []


def test_a_duplicated_case_id_is_refused(tmp_path):
    entry = '[[case]]\nid = "a"\nsource = "s"\nbefore = "x"\nafter = "y"\n'
    (tmp_path / "cases.toml").write_text(entry * 2, encoding="utf-8")
    with pytest.raises(ValueError, match="겹친다"):
        load_cases(tmp_path / "cases.toml", tmp_path)


# 서버 설정과 요청 해석


def test_replay_requests_are_off_unless_the_server_allows_them(tmp_path):
    assert RunConfig.from_env({}, tmp_path).allow_replay is False
    assert RunConfig.from_env({ALLOW_REPLAY_ENV: "1"}, tmp_path).allow_replay is True
    assert RunConfig.from_env({ALLOW_REPLAY_ENV: "0"}, tmp_path).allow_replay is False
    with pytest.raises(ConfigError):
        RunConfig.from_env({ALLOW_REPLAY_ENV: "yes please"}, tmp_path)


def test_an_allowed_demo_request_plans_the_case_source_and_names_the_case_in_the_goal():
    plan = plan_request(replay_request(), allow_replay=True)
    assert plan.replay is not None and plan.replay.id == CASE
    assert [s.id for s in plan.sources] == ["mhlw-personal-import"]
    assert plan.goal.startswith(f"보관본 재생 {CASE}:")
    same_source = replay_request(source_ids=["mhlw-personal-import"])
    assert plan_request(same_source, allow_replay=True).replay.id == CASE


@pytest.mark.parametrize(
    ("body", "allow", "message"),
    [
        (replay_request(), False, "YAKGWA_ALLOW_REPLAY"),
        ({**replay_request(), "purpose": "operation"}, True, "시연 요청"),
        (replay_request("no-such-case"), True, "모르는 보관본 재생 사례"),
        (replay_request(source_ids=["ncd-application"]), True, "출처 mhlw-personal-import만"),
    ],
)
def test_replay_requests_that_cannot_run_are_refused(body, allow, message):
    with pytest.raises(InputError, match=message):
        plan_request(body, allow_replay=allow)


def test_a_case_id_outside_the_pattern_breaks_the_contract():
    assert errors("patch-request", replay_request("../../etc/passwd"))


# HTTP 실행 API 끝까지


@pytest.fixture
def lab(tmp_path, repo, monkeypatch):  # noqa: F811
    """재생을 허용한 서버(수집 방식은 live 그대로)와 가짜 모델, 검증 대역."""
    root, base = repo
    shared = tmp_path / "shared-snapshots"
    monkeypatch.setenv(ALLOW_REPLAY_ENV, "1")
    monkeypatch.delenv(COLLECT_MODE_ENV, raising=False)
    monkeypatch.delenv(REPLAY_DIR_ENV, raising=False)
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(shared))
    answer = item(
        1,
        "VALUE_CHANGED",
        OTHER_DRUGS,
        "days_supply_limit",
        applies_to="other drugs and quasi drugs",
        old="2",
        new="1",
        unit="months",
    )
    model = FakeModel(tmp_path, [answer])
    monkeypatch.setattr(
        worker, "build_llm_client", lambda settings, state, http: (model.client, "")
    )
    sandbox = Recorder()

    def make_backend(run_id, on_stage, snapshot_dir=None):
        store = SnapshotStore(snapshot_dir or worker.run_config().snapshot_dir)
        return BackendHarness(sandbox, store, root, on_stage=on_stage, log=lambda _: None)

    runs = tmp_path / "runs"
    manager = RunManager(
        root=runs,
        launch=lambda folder: Inline(folder, make_backend),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    client = TestClient(create_app(manager, TOKEN, watch=False))
    return SimpleNamespace(
        client=client, model=model, sandbox=sandbox, shared=shared, runs=runs, base=base
    )


def test_one_request_seeds_the_before_page_and_compares_the_after_page(lab, monkeypatch):
    shared_before = _tree(REAL_REPO / "data" / "snapshots")
    status_before = _git_status()

    response = lab.client.post("/runs", json=replay_request(), headers=HEADERS)
    assert response.status_code == 202, response.text
    run_id = response.json()["run_id"]
    run = lab.client.get(f"/runs/{run_id}", headers=HEADERS).json()
    assert errors("maintenance-run", run) == []

    messages = [e["message_ko"] for e in run["events"] if e["stage"] == "CHECKING_SOURCES"]
    assert any("기준 판을 기준 스냅샷으로 심는다" in m for m in messages)
    assert any("본문이 바뀌었다" in m for m in messages)
    # 분류·번역 각 한 번. 기준 판 심기는 모델을 부르지 않는다
    assert lab.model.calls == 2
    [result] = run["delta_results"]
    assert (result["target_rule_id"], result["status"]) == ("jp-days-supply-other", "VALIDATED")
    # 시연 요청이라 검증을 통과해도 승인할 수 없다
    assert (run["result"], run["approvable"]) == ("VALIDATED", False)

    # 스냅샷은 이 실행 폴더 안에만 있고, 서버의 스냅샷 폴더는 쓰지 않았다
    store = SnapshotStore(worker.replay_snapshot_dir(lab.runs / run_id))
    state, _ = store.load("mhlw-personal-import")
    case = default_cases()[CASE]
    assert state.raw_sha256 == hashlib.sha256(case.after.read_bytes()).hexdigest()
    assert not lab.shared.exists()

    # 수정안의 두 해시(새 판·기준 판)를 /snapshots로 열 수 있다
    proposal = lab.client.get(f"/runs/{run_id}/proposal", headers=HEADERS).json()
    [snapshot] = proposal["snapshots"]
    pages = ((snapshot["new_hash"], case.after), (snapshot["previous_hash"], case.before))
    for digest, page in pages:
        served = lab.client.get(f"/snapshots/{digest}", headers=HEADERS)
        assert served.status_code == 200 and served.content == page.read_bytes()

    # 같은 사례를 다시 보내도 새 실행 폴더의 빈 기준에서 시작해 같은 변경을 찾는다
    again = lab.client.post("/runs", json=replay_request(), headers=HEADERS).json()["run_id"]
    assert lab.client.get(f"/runs/{again}", headers=HEADERS).json()["result"] == "VALIDATED"

    assert _tree(REAL_REPO / "data" / "snapshots") == shared_before
    assert _git_status() == status_before

    # 재생을 허용하지 않은 서버에서는 실행 폴더의 스냅샷을 내주지 않는다
    monkeypatch.setenv(ALLOW_REPLAY_ENV, "0")
    hidden = lab.client.get(f"/snapshots/{snapshot['new_hash']}", headers=HEADERS)
    assert hidden.status_code == 404


def test_a_server_that_does_not_allow_replay_refuses_the_request_with_422(lab, monkeypatch):
    monkeypatch.setenv(ALLOW_REPLAY_ENV, "0")
    response = lab.client.post("/runs", json=replay_request(), headers=HEADERS)
    assert response.status_code == 422
    assert "YAKGWA_ALLOW_REPLAY" in json.dumps(response.json(), ensure_ascii=False)
    assert not lab.runs.exists() or not any(lab.runs.iterdir())


# 연구 에이전트


def test_the_overlay_answers_the_replayed_url_and_passes_other_urls_on(tmp_path):
    page = tmp_path / "after.html"
    page.write_bytes(b"<p>new</p>")
    fallback = httpx.MockTransport(lambda request: httpx.Response(418))
    url = "https://www.mhlw.go.jp/a b"  # httpx가 공백을 인코딩해도 같은 주소로 본다
    with httpx.Client(transport=OverlayTransport({url: page}, fallback)) as client:
        served = client.get(url)
        assert (served.status_code, served.content) == (200, b"<p>new</p>")
        assert served.headers["content-type"].startswith("text/html")
        assert client.get("https://www.mhlw.go.jp/other").status_code == 418


def test_research_in_a_replay_run_reads_the_run_snapshots_and_the_replayed_page(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(worker, "build_llm_client", lambda settings, state, http: (None, "없음"))
    case = default_cases()[CASE]
    replay = worker.ReplayRun(case, tmp_path / "snapshots")
    with ExitStack() as resources:
        factory = worker.default_research({"research": True}, resources, replay=replay)
        researcher = factory("0" * 40)
        assert researcher.ctx.store.root == replay.snapshot_dir
        url = default_directory().resolve(case.source).record.url
        served = researcher.ctx.http_client.get(url)
        assert served.content == case.after.read_bytes()
    # 사례 실행이 아니면 서버 설정의 스냅샷 폴더를 그대로 쓴다
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(tmp_path / "shared"))
    with ExitStack() as resources:
        plain = worker.default_research({"research": True}, resources)("0" * 40)
        assert plain.ctx.store.root == tmp_path / "shared"
