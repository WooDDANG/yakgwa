"""유지보수 실행 API(#26 2단계): 인증, 실행 시작·상태·결과, 한 번에 한 실행, 제한 시간, 실행 오류.

실행 프로세스 대신 같은 프로세스에서 실행하는 가짜를 쓰고, LLM과 샌드박스도 가짜다.
"""

import json
import shutil

import pytest
from fastapi.testclient import TestClient
from test_contracts import EXAMPLES, errors
from test_patcher import FakeRunner

import patcher.__main__ as cli
from patcher import worker
from patcher.api import create_app
from patcher.harness import Harness
from patcher.runs import RunManager
from patcher.target import DEMO_TARGET, Target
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

    def poll(self):
        return None

    def kill(self):
        self.killed = True


@pytest.fixture
def target(tmp_path):
    root = tmp_path / "target"
    shutil.copytree(DEMO_TARGET, root, ignore=shutil.ignore_patterns("node_modules"))
    return Target(root)


def harness_factory(target, runner=None):
    """실행마다 가짜 샌드박스로 하네스를 만든다. S1의 독립 정답대로 판정한다."""
    verdicts = {case["id"]: case["expect"] for case in truth_for("S1")["cases"]}

    def make(run_id, options, on_stage):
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


def test_serve_uses_the_backends_port_and_token(tmp_path, monkeypatch):
    """저장소 루트 .env.example의 AI_PORT·AI_INTERNAL_TOKEN을 BE와 함께 쓴다.

    예시 값 그대로인 토큰으로는 띄우지 않는다.
    """
    (tmp_path / ".env.example").write_text(
        "AI_INTERNAL_TOKEN=example-token\nAI_PORT=8000\n", encoding="utf-8"
    )
    monkeypatch.setattr(cli, "REPO", tmp_path)
    for name in ("AI_INTERNAL_TOKEN", "AI_PORT", "HARNESS_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(ValueError, match="AI_INTERNAL_TOKEN"):
        cli.serve_token()
    monkeypatch.setenv("HARNESS_TOKEN", "old-name")  # 예전 이름은 읽지 않는다
    with pytest.raises(ValueError, match="AI_INTERNAL_TOKEN"):
        cli.serve_token()
    monkeypatch.setenv("AI_INTERNAL_TOKEN", "example-token")
    with pytest.raises(ValueError, match="예시 값"):
        cli.serve_token()
    monkeypatch.delenv("AI_INTERNAL_TOKEN")
    (tmp_path / ".env").write_text(
        "AI_INTERNAL_TOKEN=from-dotenv\nAI_PORT=9123\n", encoding="utf-8"
    )
    assert cli.serve_token() == "from-dotenv"
    assert cli.serve_port(None) == 9123
    assert cli.serve_port(7000) == 7000
    (tmp_path / ".env").unlink()
    assert cli.serve_port(None) == 8000
    monkeypatch.setenv("AI_PORT", "eighty")
    with pytest.raises(ValueError, match="AI_PORT"):
        cli.serve_port(None)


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
    assert report.startswith("# 규정 패치 수정안")


def test_a_made_up_scenario_validates_but_is_never_approvable(tmp_path, target):
    """S1은 만든 규칙(가상)이다: 검증을 통과해도 승인 버튼이 열리면 안 된다(#26)."""
    client = api(tmp_path, runs_inline(target))
    run = client.post("/runs", json=S1, headers=HEADERS).json()
    assert (run["result"], run["approvable"]) == ("VALIDATED", False)
    proposal = client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).json()
    assert proposal["approvable"] is False
    assert any("시험 시나리오" in note for note in proposal["notes"])


def test_a_change_list_run_follows_the_example_request_and_is_approvable(tmp_path, target):
    client = api(tmp_path, runs_inline(target))
    body = json.loads((EXAMPLES / "requests" / "deltas.json").read_text(encoding="utf-8"))
    run = client.post("/runs", json=body, headers=HEADERS).json()
    assert (run["status"], run["result"], run["approvable"], run["input_kind"]) == (
        "DONE",
        "VALIDATED",
        True,
        "deltas",
    )
    assert "EVALUATING" not in [event["stage"] for event in run["events"]]  # 독립 정답이 없다


def test_only_one_run_at_a_time(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    first = client.post("/runs", json={"run_id": "run-1", **S1}, headers=HEADERS)
    assert first.status_code == 202 and first.json()["status"] == "QUEUED"
    second = client.post("/runs", json=S1, headers=HEADERS)
    assert second.status_code == 409 and second.json()["running_run_id"] == "run-1"
    assert client.get("/runs/run-1/proposal", headers=HEADERS).status_code == 409  # 아직 없다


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


def test_official_sources_wait_for_step_3(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    official = {"input": {"kind": "official_sources"}}
    assert client.post("/runs", json=official, headers=HEADERS).status_code == 501


def test_unknown_runs_are_404(tmp_path):
    client = api(tmp_path, lambda folder: StuckProcess())
    assert client.get("/runs/nope", headers=HEADERS).status_code == 404
    assert client.get("/runs/..", headers=HEADERS).status_code == 404


def test_runs_past_the_time_limit_are_stopped_with_their_containers(tmp_path):
    now = [0.0]
    stuck, stopped = StuckProcess(), []
    client = api(
        tmp_path, lambda folder: stuck, timeout=60, cleanup=stopped.append, clock=lambda: now[0]
    )
    client.post("/runs", json={"run_id": "slow", **S1}, headers=HEADERS)
    now[0] = 61
    run = client.get("/runs/slow", headers=HEADERS).json()
    assert run["status"] == "ERROR" and "제한 시간(1분)" in run["error"]
    assert errors("maintenance-run", run) == []
    assert stuck.killed and stopped == ["slow"]
    assert client.post("/runs", json=S1, headers=HEADERS).status_code == 202  # 다음 실행은 된다


def test_a_missing_sandbox_is_a_run_error_with_no_result(tmp_path, target):
    class NoDocker(FakeRunner):
        def problem(self):
            return "docker가 없다"

    client = api(tmp_path, runs_inline(target, NoDocker()))
    run = client.post("/runs", json=S1, headers=HEADERS).json()
    assert run["status"] == "ERROR" and "docker가 없다" in run["error"]
    assert (run["result"], run["approvable"]) == (None, None)  # 실행 오류는 검증 실패가 아니다
    assert client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).status_code == 409


def test_runs_left_by_a_restart_are_closed_as_errors(tmp_path):
    folder = tmp_path / "runs" / "old"
    folder.mkdir(parents=True)
    (folder / "run.json").write_text('{"run_id": "old", "created_at": "2026-12-03T00:00:00Z"}')
    (folder / "request.json").write_text(json.dumps(S1))
    client = api(tmp_path, lambda f: StuckProcess())
    run = client.get("/runs/old", headers=HEADERS).json()
    assert run["status"] == "ERROR" and "다시 시작" in run["error"]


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
