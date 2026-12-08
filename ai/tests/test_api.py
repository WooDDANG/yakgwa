"""유지보수 실행 API(#26 2단계): 인증, 실행 시작·상태·결과, 한 번에 한 실행, 제한 시간, 실행 오류.

실행 프로세스 대신 같은 프로세스에서 실행하는 가짜를 쓰고, LLM과 샌드박스도 가짜다.
"""

import hashlib
import json
import shutil
import signal
import subprocess
import sys
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from test_contracts import EXAMPLES, errors
from test_patcher import FakeRunner

import api.__main__ as serve_cli
import patcher.__main__ as cli
from api import worker
from api.app import TOKEN_HEADER, create_app
from api.runs import RunManager, parse_time, stop_worker_group, write_result
from checker.store import SnapshotStore, SourceState
from core.target import DEMO_TARGET, Target
from patcher.harness import Harness
from patcher.truth import truth_for

TOKEN = "test-token"
HEADERS = {"x-internal-token": TOKEN}  # BE가 하네스를 부를 때 쓰는 헤더(#18)
S1 = {"input": {"kind": "scenario", "scenario_id": "S1"}}


class DoneProcess:
    """유지보수 실행을 그 자리에서 하고 끝난 프로세스."""

    def __init__(self, folder, make_harness):
        worker.run(folder, make_harness)

    def poll(self):
        return 0

    def kill(self):
        pass


class StuckProcess:
    """끝나지 않는 프로세스."""

    def __init__(self):
        self.killed = False
        self.stopped_with = None

    def poll(self):
        return None

    def kill(self):
        self.killed = True

    def stop(self, grace_s):
        self.stopped_with = grace_s


@pytest.fixture
def target(tmp_path):
    root = tmp_path / "target"
    shutil.copytree(DEMO_TARGET, root, ignore=shutil.ignore_patterns("node_modules"))
    return Target(root)


def harness_factory(target, runner=None):
    """실행마다 가짜 샌드박스로 하네스를 만든다. S1의 독립 정답대로 판정한다."""
    verdicts = {case["id"]: case["expect"] for case in truth_for("S1")["cases"]}

    def make(run_id, options, on_stage, resources):
        return Harness(
            target,
            runner or FakeRunner(verdicts=verdicts),
            None,
            max_attempts=options.get("max_attempts", 3),
            log=lambda _: None,
            on_stage=on_stage,
        )

    return make


def api(tmp_path, launch, **kwargs):
    """가짜 프로세스로 띄운 실행 API. 남은 프로세스·컨테이너 정리는 따로 주지 않으면 늘 확인된다."""
    kwargs.setdefault("cleanup", lambda run_id: True)
    kwargs.setdefault("stop_worker", lambda folder: True)
    manager = RunManager(root=tmp_path / "runs", launch=launch, **kwargs)
    return TestClient(create_app(manager, TOKEN, watch=False))


def runs_inline(target, runner=None):
    make = harness_factory(target, runner)
    return lambda folder: DoneProcess(folder, make)


def test_every_request_needs_the_backends_internal_token(tmp_path):
    """BE와 같은 x-internal-token이어야 한다.

    헬스 체크도 토큰이 어긋나면 401이라 BE의 연결 점검에 드러난다.
    """
    client = api(tmp_path, lambda folder: StuckProcess())
    assert client.get("/health", headers=HEADERS).json() == {"status": "ok"}
    assert client.get("/health").status_code == 401
    assert client.get("/health", headers={"x-internal-token": "wrong"}).status_code == 401
    assert client.get("/scenarios").status_code == 401
    assert (
        client.get("/scenarios", headers={"X-Harness-Token": TOKEN}).status_code == 401
    )  # 예전 헤더
    assert client.post("/runs", json=S1).status_code == 401
    assert client.get("/runs/anything").status_code == 401


def test_every_route_needs_the_token_and_the_framework_docs_are_off(tmp_path):
    """모든 요청에 토큰이 필요하다(#26).

    FastAPI가 기본으로 여는 문서 경로는 토큰 검사를 받지 않아 끈다.
    """
    client = api(tmp_path, lambda folder: StuckProcess())
    routes = [route for route in client.app.routes if hasattr(route, "methods")]
    assert {route.path for route in routes} == {
        "/health",
        "/scenarios",
        "/runs",
        "/runs/{run_id}",
        "/runs/{run_id}/proposal",
        "/runs/{run_id}/diff",
        "/runs/{run_id}/report",
        "/snapshots/{sha256}",
    }
    for route in routes:
        for method in route.methods - {"HEAD"}:
            path = route.path.replace("{run_id}", "x").replace("{sha256}", "x")
            assert client.request(method, path).status_code == 401, (method, path)
    for path in ("/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"):
        assert client.get(path, headers=HEADERS).status_code == 404, path


def test_serve_uses_the_backends_port_and_token(tmp_path, monkeypatch):
    """저장소 루트 .env.example의 AI_PORT·AI_INTERNAL_TOKEN을 BE와 함께 쓴다.

    예시 값 그대로인 토큰으로는 띄우지 않는다.
    """
    (tmp_path / ".env.example").write_text(
        "AI_INTERNAL_TOKEN=example-token\nAI_PORT=8000\n", encoding="utf-8"
    )
    monkeypatch.setattr(serve_cli, "REPO", tmp_path)
    for name in ("AI_INTERNAL_TOKEN", "AI_PORT", "HARNESS_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(ValueError, match="AI_INTERNAL_TOKEN"):
        serve_cli.serve_token()
    monkeypatch.setenv("HARNESS_TOKEN", "old-name")  # 예전 이름은 읽지 않는다
    with pytest.raises(ValueError, match="AI_INTERNAL_TOKEN"):
        serve_cli.serve_token()
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "example-token")
    with pytest.raises(ValueError, match="예시 값"):
        serve_cli.serve_token()
    monkeypatch.delenv("AI_INTERNAL_TOKEN")
    (tmp_path / ".env").write_text(
        "AI_INTERNAL_TOKEN=from-dotenv\nAI_PORT=9123\n", encoding="utf-8"
    )
    assert serve_cli.serve_token() == "from-dotenv"
    assert serve_cli.serve_port(None) == 9123
    assert serve_cli.serve_port(7000) == 7000
    (tmp_path / ".env").unlink()
    assert serve_cli.serve_port(None) == 8000
    monkeypatch.setenv("AI_PORT", "eighty")
    with pytest.raises(ValueError, match="AI_PORT"):
        serve_cli.serve_port(None)


def test_scenarios_are_listed_with_their_expectations(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    items = client.get("/scenarios", headers=HEADERS).json()
    assert [item["id"] for item in items] == ["S1", "S2", "S3", "S3b", "S4", "S6", "S7"]
    s3 = next(item for item in items if item["id"] == "S3")
    assert s3["expect"] == ["CODE"] and s3["has_answer_key"] is True


def test_a_scenario_run_finishes_and_matches_the_contract(tmp_path, target):
    client = api(tmp_path, runs_inline(target))
    started = client.post("/runs", json=S1, headers=HEADERS)
    assert started.status_code == 202
    run_id = started.json()["run_id"]
    run = client.get(f"/runs/{run_id}", headers=HEADERS).json()
    assert errors("maintenance-run", run) == []
    assert (run["status"], run["result"], run["stage"]) == ("DONE", "VALIDATED", None)
    stages = [event["stage"] for event in run["events"]]
    assert stages == ["ROUTING", "BASELINE", "DATA_PATCH", "VALIDATING", "EVALUATING"]
    proposal = client.get(f"/runs/{run_id}/proposal", headers=HEADERS).json()
    assert errors("change-proposal", proposal) == []
    assert proposal["run_id"] == run_id and proposal["ground_truth"]["failed"] == 0
    assert "data/policies/jp.json" in client.get(f"/runs/{run_id}/diff", headers=HEADERS).text
    report = client.get(f"/runs/{run_id}/report", headers=HEADERS).text
    assert report.startswith("# 변경 보고서")


def test_a_made_up_scenario_validates_but_is_never_approvable(tmp_path, target):
    """S1은 만든 규칙(가상)이다: 검증을 통과해도 승인 버튼이 열리면 안 된다(#26)."""
    client = api(tmp_path, runs_inline(target))
    run = client.post("/runs", json=S1, headers=HEADERS).json()
    assert (run["result"], run["approvable"]) == ("VALIDATED", False)
    proposal = client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).json()
    assert proposal["approvable"] is False
    assert any("시험 시나리오" in note for note in proposal["notes"])


def test_a_change_list_run_follows_the_example_request_on_the_demo_target(tmp_path, target):
    """RegulationDelta 목록은 데모 대상에서 실행하고, 데모 대상의 수정안은 승인할 수 없다(#290)."""
    client = api(tmp_path, runs_inline(target))
    body = json.loads((EXAMPLES / "requests" / "deltas.json").read_text(encoding="utf-8"))
    run = client.post("/runs", json=body, headers=HEADERS).json()
    assert (run["status"], run["result"], run["approvable"], run["input_kind"]) == (
        "DONE",
        "VALIDATED",
        False,
        "deltas",
    )
    assert (run["purpose"], run["target"]) == ("demo", "demo")
    proposal = client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).json()
    assert any("데모 대상" in note for note in proposal["notes"])
    assert "EVALUATING" not in [event["stage"] for event in run["events"]]  # 독립 정답이 없다


def test_only_one_run_at_a_time(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    first = client.post("/runs", json={"run_id": "run-1", **S1}, headers=HEADERS)
    assert first.status_code == 202 and first.json()["status"] == "QUEUED"
    second = client.post("/runs", json=S1, headers=HEADERS)
    assert second.status_code == 409 and second.json()["running_run_id"] == "run-1"
    for item in ("proposal", "diff", "report"):  # 아직 끝나지 않았다
        assert client.get(f"/runs/run-1/{item}", headers=HEADERS).status_code == 409


def test_runs_without_a_proposal_serve_only_the_change_report(tmp_path, target):
    """수정안은 검증 통과·검증 실패에만 있다. 변경 보고서는 끝난 실행마다 따로 받는다(용어집)."""
    client = api(tmp_path, runs_inline(target))
    for scenario_id, result in (("S7", "NO_CHANGE"), ("S4", "ESCALATED")):
        body = {"input": {"kind": "scenario", "scenario_id": scenario_id}}
        run = client.post("/runs", json=body, headers=HEADERS).json()
        assert (run["status"], run["result"], run["approvable"]) == ("DONE", result, False)
        for item in ("proposal", "diff"):
            missing = client.get(f"/runs/{run['run_id']}/{item}", headers=HEADERS)
            assert missing.status_code == 404 and "수정안이 없는" in missing.json()["detail"]
        report = client.get(f"/runs/{run['run_id']}/report", headers=HEADERS)
        assert report.status_code == 200 and report.text.startswith("# 변경 보고서")
        assert "수정안이 없다" in report.text


def test_a_run_id_is_used_once(tmp_path, target):
    client = api(tmp_path, runs_inline(target))
    body = {"run_id": "run-1", "input": {"kind": "scenario", "scenario_id": "S7"}}
    assert client.post("/runs", json=body, headers=HEADERS).json()["result"] == "NO_CHANGE"
    assert client.post("/runs", json=body, headers=HEADERS).status_code == 409


def test_requests_that_break_the_contract_get_422(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    bad = [
        {},
        {"input": {"kind": "scenario"}},
        {"run_id": "../outside", **S1},
        {"job_id": "old-name", **S1},  # 예전 이름
        {**S1, "callback_url": "http://be.internal/example/ai-callback"},  # 요청마다 받지 않는다
        {"input": {"kind": "change_report", "report": {}}},  # 이제 check_result
        {"input": {"kind": "scenario", "scenario_id": "S99"}},
        {"input": {"kind": "deltas", "deltas": [{"id": "D1", "op": "MOVE"}]}},
    ]
    for body in bad:
        assert client.post("/runs", json=body, headers=HEADERS).status_code == 422, body
    assert client.post("/runs", content=b"not json", headers=HEADERS).status_code == 422


CHECK_RESULT = {
    "report_id": "2026-12-04T00-00-00Z",
    "checked_at": "2026-12-04T00:00:00Z",
    "sources_checked": 1,
    "summary": {"error": 1},
    "changes": [],
    "needs_review": [],
    "llm_dismissed": [],
    "source_alerts": [],
}


def check_result_run(**fields) -> dict:
    return {"input": {"kind": "check_result", "check_result": {**CHECK_RESULT, **fields}}}


def test_a_malformed_check_result_gets_422_with_the_field_path(tmp_path):
    """점검 결과의 항목 모양이 틀리면 500이 아니라 422와 틀린 필드의 경로를 돌려준다."""
    client = api(tmp_path, lambda folder: StuckProcess())
    where = "input/check_result"
    llm = {"kind": "NEW_RULE", "condition_type": "", "ingredient": 5}  # 성분이 글이 아니다
    cases = [
        ({"changes": [1]}, f"{where}/changes/0", "is not of type 'object'"),
        ({"changes": [{"op": "ADD"}]}, f"{where}/changes/0", "'rule' is a required property"),
        ({"changes": [{"op": "ADD", "rule": "x"}]}, f"{where}/changes/0/rule", "is not of type"),
        (
            {"changes": [{"op": "UPDATE", "rule_id": "JP-IMPORT-x", "field": "value"}]},
            f"{where}/changes/0",
            "'new' is a required property",
        ),
        (
            {"needs_review": [{"llm": llm}]},
            f"{where}/needs_review/0/llm/ingredient",
            "is not of type",
        ),
        ({"llm_dismissed": [{"checks": [True]}]}, f"{where}/llm_dismissed/0/checks", "not of type"),
        ({"source_alerts": [{"type": "FETCH_FAILED"}]}, f"{where}/source_alerts/0", "'source_id'"),
    ]
    for fields, path, message in cases:
        response = client.post("/runs", json=check_result_run(**fields), headers=HEADERS)
        assert response.status_code == 422, fields
        found = response.json()["errors"]
        assert any(e.startswith(f"{path}: ") and message in e for e in found), (fields, found)


def test_a_check_result_whose_source_failed_runs_and_goes_to_people(tmp_path, target):
    alert = {"type": "FETCH_FAILED", "source_id": "ncd-application-en", "detail": "HTTP 503"}
    client = api(tmp_path, runs_inline(target))
    run = client.post("/runs", json=check_result_run(source_alerts=[alert]), headers=HEADERS)
    assert run.status_code == 202
    assert (run.json()["status"], run.json()["result"]) == ("DONE", "ESCALATED")


def test_official_sources_requests_start_on_the_backend(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    official = {"purpose": "operation", "input": {"kind": "official_sources"}}
    run = client.post("/runs", json=official, headers=HEADERS)
    assert run.status_code == 202
    assert (run.json()["input_kind"], run.json()["target"]) == ("official_sources", "backend")


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"input": {"kind": "official_sources", "source_ids": ["nope"]}}, "nope"),
        ({"input": {"kind": "official_sources"}, "target": "demo"}, "실제 BE 대상에서만"),
    ],
)
def test_official_sources_requests_that_cannot_run_are_422(tmp_path, fields, message):
    client = api(tmp_path, lambda folder: StuckProcess())
    response = client.post("/runs", json=fields, headers=HEADERS)
    assert response.status_code == 422 and message in response.json()["detail"]


def snapshot_api(tmp_path):
    """스냅샷 저장소(시험 전용 폴더)를 직접 준 실행 API와 저장소."""
    store = SnapshotStore(tmp_path / "snapshots")
    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: StuckProcess(),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    return TestClient(create_app(manager, TOKEN, watch=False, snapshots=store)), store


def save_snapshot(store, source_id, raw, ext):
    state = SourceState(url="https://example.test/x", raw_sha256=hashlib.sha256(raw).hexdigest())
    store.save_version(source_id, state, ["본문"], raw, ext)
    return state.raw_sha256


def test_a_stored_snapshot_is_served_by_hash_in_its_original_format(tmp_path):
    client, store = snapshot_api(tmp_path)
    html = b"<p>days supply 2 months</p>"
    pdf = b"%PDF-1.7 \x00\xff binary"
    html_hash = save_snapshot(store, "src-html", html, "html")
    pdf_hash = save_snapshot(store, "src-pdf", pdf, "pdf")
    got = client.get(f"/snapshots/{html_hash}", headers=HEADERS)
    assert (got.status_code, got.content) == (200, html)
    assert got.headers["content-type"].startswith("text/html")
    assert got.headers["x-content-type-options"] == "nosniff"
    assert got.headers["content-security-policy"] == "sandbox"
    got = client.get(f"/snapshots/{pdf_hash}", headers=HEADERS)
    assert (got.status_code, got.content) == (200, pdf)
    assert got.headers["content-type"] == "application/pdf"
    assert "content-security-policy" not in got.headers


def test_a_replaced_snapshot_is_still_served_from_history(tmp_path):
    client, store = snapshot_api(tmp_path)
    old = save_snapshot(store, "src", b"<p>old</p>", "html")
    new = save_snapshot(store, "src", b"<p>new</p>", "html")
    assert client.get(f"/snapshots/{old}", headers=HEADERS).content == b"<p>old</p>"
    assert client.get(f"/snapshots/{new}", headers=HEADERS).content == b"<p>new</p>"


def test_snapshots_need_the_internal_token(tmp_path):
    client, store = snapshot_api(tmp_path)
    digest = save_snapshot(store, "src", b"<p>x</p>", "html")
    assert client.get(f"/snapshots/{digest}").status_code == 401
    assert client.get(f"/snapshots/{digest}", headers={TOKEN_HEADER: "wrong"}).status_code == 401


def test_an_unknown_hash_is_404_and_a_malformed_one_is_rejected_without_reading_files(
    tmp_path, monkeypatch
):
    client, store = snapshot_api(tmp_path)
    save_snapshot(store, "src", b"<p>x</p>", "html")
    assert client.get(f"/snapshots/{'0' * 64}", headers=HEADERS).status_code == 404
    reads = []
    monkeypatch.setattr(SnapshotStore, "find_raw", lambda self, digest: reads.append(digest))
    for bad in ("abc", "A" * 64, "g" * 64, "0" * 63, "0" * 65):
        assert client.get(f"/snapshots/{bad}", headers=HEADERS).status_code == 422, bad
    for bad in ("..%2F..%2Fetc%2Fpasswd", "%2e%2e"):  # 경로 문자는 어느 쪽이든 저장소에 닿지 않는다
        assert client.get(f"/snapshots/{bad}", headers=HEADERS).status_code in (404, 422), bad
    assert reads == []  # 형식이 맞지 않으면 저장소를 읽지 않는다


def test_a_tampered_stored_file_is_not_served_under_the_hash(tmp_path):
    client, store = snapshot_api(tmp_path)
    digest = save_snapshot(store, "src", b"<p>x</p>", "html")
    (store.root / "src" / "latest.html").write_bytes(b"<p>changed</p>")
    assert client.get(f"/snapshots/{digest}", headers=HEADERS).status_code == 404


def test_unknown_runs_are_404(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    assert client.get("/runs/nope", headers=HEADERS).status_code == 404
    assert client.get("/runs/..", headers=HEADERS).status_code == 404


def test_runs_past_the_time_limit_are_stopped_with_their_containers(tmp_path):
    now = [0.0]
    stuck, stopped = StuckProcess(), []
    client = api(
        tmp_path,
        lambda folder: stuck,
        timeout=60,
        cleanup=lambda run_id: stopped.append(run_id) or True,
        clock=lambda: now[0],
    )
    client.post("/runs", json={"run_id": "slow", **S1}, headers=HEADERS)
    now[0] = 61
    run = client.get("/runs/slow", headers=HEADERS).json()
    assert run["status"] == "ERROR" and "제한 시간(1분)" in run["error"]
    assert errors("maintenance-run", run) == []
    assert stuck.stopped_with == 10 and stopped == ["slow"]  # lease를 풀 기회(10초)를 준다
    assert client.post("/runs", json=S1, headers=HEADERS).status_code == 202  # 다음 실행은 된다


class FinishesWhenStopped(StuckProcess):
    """멈추라는 말을 듣고 정리하다가 결과(DONE)를 쓰려는 실행 프로세스."""

    def __init__(self, folder):
        super().__init__()
        self.folder = folder

    def stop(self, grace_s):
        super().stop(grace_s)
        worker.finish(self.folder, "DONE", result="VALIDATED", approvable=True)


def test_a_timed_out_run_keeps_its_time_limit_error_while_the_worker_cleans_up(tmp_path):
    """#166: 정리할 기회를 준 동안 실행 프로세스가 결과를 쓰려 해도 시간 초과 결과는 그대로다."""
    now = [0.0]
    client = api(tmp_path, FinishesWhenStopped, timeout=60, clock=lambda: now[0])
    client.post("/runs", json={"run_id": "slow", **S1}, headers=HEADERS)
    now[0] = 61
    run = client.get("/runs/slow", headers=HEADERS).json()
    assert run["status"] == "ERROR" and run["error"] == "제한 시간(1분)을 넘겨 멈췄다"
    assert (run["result"], run["approvable"]) == (None, None)


def test_a_missing_sandbox_is_a_run_error_with_no_result(tmp_path, target):
    class NoDocker(FakeRunner):
        def problem(self):
            return "docker가 없다"

    client = api(tmp_path, runs_inline(target, NoDocker()))
    run = client.post("/runs", json=S1, headers=HEADERS).json()
    assert run["status"] == "ERROR" and "docker가 없다" in run["error"]
    assert (run["result"], run["approvable"]) == (None, None)  # 실행 오류는 검증 실패가 아니다
    for item in ("proposal", "diff", "report"):  # 실행 오류에는 결과 파일이 없다
        assert client.get(f"/runs/{run['run_id']}/{item}", headers=HEADERS).status_code == 404


def leftover_run(tmp_path, run_id="old"):
    """이전 하네스가 남긴, 끝나지 않은 실행 폴더."""
    folder = tmp_path / "runs" / run_id
    folder.mkdir(parents=True)
    meta = {"run_id": run_id, "created_at": "2026-12-04T00:00:00Z"}
    (folder / "run.json").write_text(json.dumps(meta), encoding="utf-8")
    (folder / "request.json").write_text(json.dumps(S1), encoding="utf-8")
    (folder / "worker.json").write_text("{}", encoding="utf-8")
    return folder


def sleeper(folder_arg):
    """실행 프로세스처럼 자기 세션에서 돌고 명령줄이 '… api.worker <실행 폴더>'로 끝난다."""
    return subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(60)", "-m", "api.worker", folder_arg],
        start_new_session=True,
    )


def test_a_restart_stops_the_old_worker_and_containers_before_closing_the_run(tmp_path):
    """다시 시작한 하네스는 남은 실행 프로세스(그룹)와 검증 컨테이너를 멈춘 뒤 ERROR로 닫는다."""
    folder = leftover_run(tmp_path)
    leftover = sleeper(str(folder))
    stranger = sleeper(f"{folder}0")  # 다른 실행 폴더를 맡은 프로세스는 건드리지 않는다
    try:
        stopped = []
        client = api(
            tmp_path,
            lambda f: StuckProcess(),
            cleanup=lambda run_id: stopped.append(run_id) or True,
            stop_worker=stop_worker_group,
        )
        assert leftover.wait(timeout=10) == -signal.SIGKILL
        assert stranger.poll() is None
        run = client.get("/runs/old", headers=HEADERS).json()
        assert run["status"] == "ERROR" and "다시 시작" in run["error"]
        assert stopped == ["old"] and not (folder / "worker.json").exists()
        assert client.post("/runs", json=S1, headers=HEADERS).status_code == 202
    finally:
        for process in (leftover, stranger):
            process.kill()
            process.wait()


def test_new_runs_wait_until_the_old_runs_leftovers_are_confirmed_gone(tmp_path):
    """남은 컨테이너를 확인하지 못하면(docker가 응답하지 않음) 확인될 때까지 새 실행은 409다."""
    leftover_run(tmp_path)
    docker_answers = [False]
    client = api(tmp_path, lambda f: StuckProcess(), cleanup=lambda run_id: docker_answers[0])
    assert client.get("/runs/old", headers=HEADERS).json()["status"] == "ERROR"
    blocked = client.post("/runs", json=S1, headers=HEADERS)
    assert blocked.status_code == 409 and blocked.json()["running_run_id"] == "old"
    assert "확인하지 못해" in blocked.json()["detail"]
    docker_answers[0] = True
    assert client.post("/runs", json=S1, headers=HEADERS).status_code == 202


def test_shutting_down_stops_the_running_run_and_its_containers(tmp_path):
    stuck, stopped = StuckProcess(), []
    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: stuck,
        cleanup=lambda run_id: stopped.append(run_id) or True,
        stop_worker=lambda folder: True,
    )
    with TestClient(create_app(manager, TOKEN, watch=False)) as client:
        started = client.post("/runs", json={"run_id": "live", **S1}, headers=HEADERS)
        assert started.status_code == 202
    assert stuck.killed and stopped == ["live"]
    run = manager.status("live")
    assert run["status"] == "ERROR" and "종료" in run["error"]


class LateProcess:
    """마감 시각 1초 뒤에 결과(DONE)를 쓰고 끝난 프로세스. 감시 주기 사이에 끝났다."""

    def __init__(self, folder):
        deadline = json.loads((folder / "run.json").read_text(encoding="utf-8"))["deadline_at"]
        write_result(folder, "DONE", result="VALIDATED", approvable=True)
        record = json.loads((folder / "result.json").read_text(encoding="utf-8"))
        record["finished_at"] = f"{parse_time(deadline) + timedelta(seconds=1):%Y-%m-%dT%H:%M:%SZ}"
        (folder / "result.json").write_text(json.dumps(record), encoding="utf-8")

    def poll(self):
        return 0

    def kill(self):
        pass


def test_a_run_that_ends_after_its_deadline_is_a_run_error(tmp_path):
    """끝난 시각이 마감 시각보다 늦으면 결과를 버리고 실행 오류로 적는다."""
    client = api(tmp_path, LateProcess, timeout=60)
    run = client.post("/runs", json={"run_id": "late", **S1}, headers=HEADERS).json()
    assert run["status"] == "ERROR" and "제한 시간(1분)을 넘겨 끝났다" in run["error"]
    assert (run["result"], run["approvable"]) == (None, None)
    assert errors("maintenance-run", run) == []
    assert client.get("/runs/late/proposal", headers=HEADERS).status_code == 404


def test_the_worker_keeps_a_result_the_api_already_wrote(tmp_path, target):
    """실행 API가 먼저 닫은 실행(재시작, 제한 시간)의 결과를 실행 프로세스가 덮어쓰지 않는다."""
    folder = tmp_path / "runs" / "closed"
    folder.mkdir(parents=True)
    (folder / "request.json").write_text(json.dumps(S1), encoding="utf-8")
    write_result(folder, "ERROR", error="하네스가 다시 시작되어 실행이 중단됐다")
    worker.run(folder, harness_factory(target))
    result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
    assert result["status"] == "ERROR" and "다시 시작" in result["error"]


def test_the_worker_closes_the_llm_client_even_if_building_the_harness_fails(tmp_path, monkeypatch):
    """#115: 기본 하네스가 LLM 클라이언트를 연 뒤 샌드박스 러너에서 실패해도 닫는다."""
    folder = tmp_path / "runs" / "broken"
    folder.mkdir(parents=True)
    (folder / "request.json").write_text(json.dumps(S1), encoding="utf-8")
    monkeypatch.setenv("NVIDIA_API_KEY", "testkey-nvapi-test")
    monkeypatch.setattr(worker, "LLM_STATE", tmp_path / "llm")
    closed = []
    build = worker.build_llm_client

    def build_and_watch(*args, **kwargs):
        client, why = build(*args, **kwargs)
        close = client.close
        client.close = lambda: (closed.append(True), close())
        return client, why

    def no_sandbox(**_kwargs):
        raise RuntimeError("샌드박스 러너를 만들지 못했다")

    monkeypatch.setattr(worker, "build_llm_client", build_and_watch)
    monkeypatch.setattr(worker, "DockerRunner", no_sandbox)
    worker.run(folder)
    result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
    assert result["status"] == "ERROR" and "샌드박스 러너" in result["error"]
    assert closed == [True]


def test_the_cli_reports_a_missing_sandbox_as_a_run_error(tmp_path, target, monkeypatch, capsys):
    """명령줄도 실행 오류를 검증 실패로 적지 않고, 수정안을 쓰지 않는다(#26)."""

    class NoDocker(FakeRunner):
        def problem(self):
            return "docker가 없다"

    monkeypatch.setattr(cli, "DockerRunner", NoDocker)
    out = tmp_path / "patches"
    args = cli.build_parser().parse_args(
        ["propose", "--scenario", "S1", "--target", str(target.root), "--out", str(out), "--no-llm"]
    )
    assert cli.cmd_propose(args) == 2
    assert "실행 오류: 검증할 수 없음: docker가 없다" in capsys.readouterr().err
    assert not out.exists() or not any(out.iterdir())


def test_evaluation_never_saves_a_made_up_scenario_as_approvable(tmp_path, target, monkeypatch):
    """평가 명령이 저장한 S1(만든 규칙) 수정안도 승인할 수 없어야 한다(용어집, #26)."""
    verdicts = {case["id"]: case["expect"] for case in truth_for("S1")["cases"]}
    monkeypatch.setattr(cli, "DockerRunner", lambda: FakeRunner(verdicts=verdicts))
    monkeypatch.setattr(cli, "RESULTS", tmp_path / "results")
    out = tmp_path / "patches"
    args = cli.build_parser().parse_args(
        ["evaluate", "--scenarios", "S1", "--repeat", "1", "--no-llm"]
        + ["--target", str(target.root), "--out", str(out)]
    )
    assert cli.cmd_evaluate(args) == 0
    (saved,) = out.glob("evaluation-*/S1-run1/proposal.json")
    proposal = json.loads(saved.read_text(encoding="utf-8"))
    assert (proposal["status"], proposal["approvable"]) == ("VALIDATED", False)
