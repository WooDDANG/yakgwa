"""동시 실행 상한(AI_MAX_CONCURRENT_RUNS)과 실행끼리 나눠 쓰는 자원. 가짜 실행 프로세스만 쓴다."""

import json
import threading
from pathlib import Path

import pytest

from api.runs import Busy, RunManager, max_runs_from_env, read_json, write_result
from api.worker import replay_snapshot_dir
from checker.store import SnapshotStore, SourceState
from llm.budget import Budget

REQUEST = {"input": {"kind": "official_sources"}}


class Fake:
    """poll()이 None이면 실행 중. exit_code를 정하면 그 코드로 끝난다."""

    def __init__(self, stop_fails=False):
        self.exit_code = None
        self.stop_fails = stop_fails
        self.stopped = False
        self.killed = False

    def poll(self):
        return self.exit_code

    def kill(self):
        self.killed = True

    def stop(self, grace_s):
        if self.stop_fails:
            raise RuntimeError("멈추지 못했다")
        self.stopped = True


class Lab:
    def __init__(self, tmp_path, max_runs, **kwargs):
        self.processes: dict[str, Fake] = {}
        self.now = 0.0
        self.worker_ok = True
        self.kwargs = kwargs
        self.root = tmp_path / "runs"
        self.manager = self.make(max_runs)

    def launch(self, folder: Path):
        self.processes[folder.name] = Fake(self.kwargs.get("stop_fails") == folder.name)
        return self.processes[folder.name]

    def make(self, max_runs):
        return RunManager(
            self.root,
            timeout=60,
            launch=self.launch,
            stop_worker=lambda folder: self.worker_ok,
            clock=lambda: self.now,
            max_runs=max_runs,
        )

    def start(self, run_id):
        return self.manager.start({**REQUEST, "run_id": run_id})

    def finish(self, run_id, status="DONE"):
        folder = self.root / run_id
        write_result(folder, status, result="NO_CHANGE", approvable=False)
        self.processes[run_id].exit_code = 0


def started(lab, *ids):
    for run_id in ids:
        lab.start(run_id)
        events = lab.root / run_id / "events.jsonl"
        events.write_text(json.dumps({"at": "t", "stage": "ROUTING", "message_ko": "m"}) + "\n")


def test_상한_2에서_두_실행이_동시에_RUNNING이고_세_번째는_Busy(tmp_path):
    lab = Lab(tmp_path, 2)
    started(lab, "run-a", "run-b")
    assert {lab.manager.status(r)["status"] for r in ("run-a", "run-b")} == {"RUNNING"}
    with pytest.raises(Busy) as busy:
        lab.start("run-c")
    assert busy.value.running == ["run-a", "run-b"]
    assert not (lab.root / "run-c").exists()


def test_한_실행이_끝나거나_실패하면_새_실행을_받는다(tmp_path):
    lab = Lab(tmp_path, 2)
    started(lab, "run-a", "run-b")
    lab.finish("run-a")
    lab.start("run-c")  # 끝난 자리
    with pytest.raises(Busy):
        lab.start("run-d")
    lab.processes["run-b"].exit_code = 1  # 결과 없이 죽음
    lab.start("run-d")
    assert lab.manager.status("run-b")["status"] == "ERROR"
    assert lab.manager.status("run-a")["status"] == "DONE"


def test_기본_상한은_1이라_지금처럼_한_번에_한_실행(tmp_path, monkeypatch):
    assert max_runs_from_env(None) == 1 and max_runs_from_env("") == 1
    lab = Lab(tmp_path, 1)
    lab.start("run-a")
    with pytest.raises(Busy) as busy:
        lab.start("run-b")
    assert busy.value.running == ["run-a"]
    lab.finish("run-a")
    lab.start("run-b")


@pytest.mark.parametrize("value", ["0", "17", "-1", "abc", "1.5"])
def test_상한_환경_변수는_1에서_16의_정수만(value):
    with pytest.raises(ValueError):
        max_runs_from_env(value)
    assert max_runs_from_env("16") == 16


def test_상한_밖의_max_runs는_거절한다(tmp_path):
    for bad in (0, 17):
        with pytest.raises(ValueError):
            RunManager(tmp_path / "r", max_runs=bad)


def test_한_실행의_타임아웃과_정리_실패가_다른_실행에_영향이_없다(tmp_path):
    lab = Lab(tmp_path, 3, stop_fails="run-a")
    lab.start("run-a")
    lab.now = 50
    started(lab, "run-b")
    lab.now = 70  # run-a만 제한 시간(60초)을 넘겼다. 멈추는 중 오류가 난다
    lab.manager.reap()
    assert lab.manager.status("run-b")["status"] == "RUNNING"
    assert "run-a" in lab.manager._running  # 다음 감시 때 다시 살핀다
    lab.start("run-c")  # 새 실행도 받는다(상한 3에 자리 있음)
    lab.finish("run-b")
    assert lab.manager.status("run-b")["status"] == "DONE"
    assert lab.manager.status("run-c")["status"] == "QUEUED"
    lab.now = 200  # run-c도 시간 초과, run-a는 여전히 정리 실패
    lab.manager.reap()
    assert lab.manager.status("run-c")["status"] == "ERROR"
    assert "제한 시간" in lab.manager.status("run-c")["error"]


def test_타임아웃은_실행마다_따로_센다(tmp_path):
    lab = Lab(tmp_path, 2)
    lab.start("run-a")
    lab.now = 40
    lab.start("run-b")
    lab.now = 70
    lab.manager.reap()
    assert lab.manager.status("run-a")["error"].startswith("제한 시간")
    assert lab.processes["run-a"].stopped and not lab.processes["run-b"].stopped
    assert lab.manager.status("run-b")["status"] == "QUEUED"


def test_정리를_확인하지_못한_실행은_자리를_차지한다(tmp_path):
    lab = Lab(tmp_path, 2)
    lab.worker_ok = False
    started(lab, "run-a", "run-b")
    lab.processes["run-a"].exit_code = 1
    lab.manager.reap()  # run-a는 끝났지만 정리를 확인하지 못했다(worker_gone이라 확인됨)
    # 시간 초과는 worker_gone=True라 확인된 것으로 본다. 재시작 복구는 확인하지 못할 수 있다.
    lab.start("run-c")
    lab.manager._unsettled["run-x"] = False
    with pytest.raises(Busy) as busy:
        lab.start("run-d")
    assert "run-x" in busy.value.running


def test_상한_1에서는_정리_미확인이_새_실행을_막고_확인되면_푼다(tmp_path):
    lab = Lab(tmp_path, 1)
    lab.start("run-a")
    lab.manager._running.clear()
    lab.manager._unsettled["run-a"] = False
    lab.worker_ok = False  # 정리를 여전히 확인하지 못한다
    with pytest.raises(Busy) as busy:
        lab.start("run-b")
    assert "확인하지" in str(busy.value)
    (lab.root / "run-a" / "worker.json").write_text("{}")
    lab.worker_ok = True
    lab.manager.reap()  # 이제 확인된다
    assert not lab.manager._unsettled
    lab.start("run-b")


def test_재시작_복구는_남은_모든_실행을_정리한다(tmp_path):
    lab = Lab(tmp_path, 3)
    started(lab, "run-a", "run-b", "run-c")
    lab.finish("run-c")
    (lab.root / "run-c" / "worker.json").unlink()  # 끝나고 정리까지 확인한 실행
    reborn = lab.make(3)
    for run_id in ("run-a", "run-b"):
        result = read_json(lab.root / run_id / "result.json")
        assert result["status"] == "ERROR" and "다시 시작" in result["error"]
        assert not (lab.root / run_id / "worker.json").exists()
    assert read_json(lab.root / "run-c" / "result.json")["status"] == "DONE"
    assert not reborn._running and not reborn._unsettled


def test_close는_모든_실행을_멈추고_한_실행의_실패가_다른_실행을_막지_않는다(tmp_path):
    lab = Lab(tmp_path, 2)
    started(lab, "run-a", "run-b")

    def boom():
        raise RuntimeError("kill 실패")

    lab.processes["run-a"].kill = boom
    lab.manager.close()
    assert lab.processes["run-b"].killed
    assert read_json(lab.root / "run-b" / "result.json")["status"] == "ERROR"


def test_보관본_재생_실행은_실행마다_다른_스냅샷_폴더를_쓴다(tmp_path):
    a, b = tmp_path / "run-a", tmp_path / "run-b"
    assert replay_snapshot_dir(a) != replay_snapshot_dir(b)
    assert replay_snapshot_dir(a).parent == a


def test_같은_출처의_기준_스냅샷을_동시에_저장해도_깨지지_않는다(tmp_path):
    state = SourceState(
        url="https://example.org", raw_sha256="a" * 64, checked_at="2026-12-01T00:00:00Z"
    )
    errors = []

    def save(i):
        try:
            SnapshotStore(tmp_path).save_version(
                "src", state, ["줄"], b"<html>same</html>", "html", None
            )
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=save, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors
    folder = tmp_path / "src"
    assert (folder / "latest.html").read_bytes() == b"<html>same</html>"
    assert json.loads((folder / "state.json").read_text())["raw_sha256"] == "a" * 64
    assert not list(folder.glob(".*.tmp"))


def test_하루_요청_수는_여러_프로세스가_세도_잃지_않는다(tmp_path):
    path = tmp_path / "usage.json"
    budgets = [Budget(path, 1000, today="2026-12-13") for _ in range(4)]

    def spend(budget):
        for _ in range(25):
            budget.spend()

    threads = [threading.Thread(target=spend, args=(b,)) for b in budgets]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert json.loads(path.read_text())["2026-12-13"]["requests"] == 100
