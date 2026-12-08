"""BE 내부 알림 전송(#187). 테스트용 HTTP 서버로 받은 내용, 순서, 재시도를 확인한다."""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from api.notify import PATH, RunNotifier
from api.runs import EventLog, RunManager, write_result


class FakeBe:
    """알림을 받아 적는 테스트용 서버. responses에 상태 코드를 차례로 넣으면 그대로 답한다."""

    def __init__(self) -> None:
        self.received: list[dict] = []
        self.responses: list[int] = []
        be = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                be.received.append(
                    {
                        "path": self.path,
                        "token": self.headers.get("x-internal-token"),
                        "body": body,
                    }
                )
                code = be.responses.pop(0) if be.responses else 200
                self.send_response(code)
                self.send_header("content-length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def be():
    server = FakeBe()
    yield server
    server.close()


def wait_for(condition, seconds=5.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.01)
    return False


def notifier(be, **kwargs):
    kwargs.setdefault("delays", (0.01, 0.01, 0.01))
    return RunNotifier(be.url, "secret", **kwargs)


def test_경로와_토큰과_본문과_순서(be):
    sender = notifier(be)
    sender.notify("run-a", "QUEUED")
    assert wait_for(lambda: len(be.received) == 1)
    sender.notify("run-a", "RUNNING")
    sender.notify("run-b", "DONE")
    assert wait_for(lambda: len(be.received) == 3)
    sender.close()
    assert [r["path"] for r in be.received] == [PATH] * 3
    assert {r["token"] for r in be.received} == {"secret"}
    assert [r["body"] for r in be.received] == [
        {"run_id": "run-a", "status": "QUEUED"},
        {"run_id": "run-a", "status": "RUNNING"},
        {"run_id": "run-b", "status": "DONE"},
    ]


def test_5xx면_다시_보내고_받으면_멈춘다(be):
    be.responses = [503, 500]
    sender = notifier(be)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: len(be.received) == 3)
    time.sleep(0.1)
    sender.close()
    assert len(be.received) == 3


def test_연결이_안_돼도_예외없이_횟수만큼_시도하고_멈춘다():
    logs = []
    sender = RunNotifier("http://127.0.0.1:1", "secret", delays=(0.01, 0.01), log=logs.append)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: any("멈춘다" in line for line in logs))
    sender.close()


def test_5xx만_계속되면_지연_횟수_더하기_한_번에서_멈춘다(be):
    be.responses = [503] * 20
    sender = notifier(be)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: len(be.received) == 4)
    time.sleep(0.2)
    sender.close()
    assert len(be.received) == 4


def test_4xx는_다시_보내지_않는다(be):
    be.responses = [400]
    sender = notifier(be)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: len(be.received) == 1)
    time.sleep(0.1)
    sender.close()
    assert len(be.received) == 1


def test_404와_429는_다시_보낸다(be):
    be.responses = [404, 429]
    sender = notifier(be)
    sender.notify("run-a", "QUEUED")
    assert wait_for(lambda: len(be.received) == 3)
    sender.close()


def test_재시도를_기다리는_동안_다른_알림이_막히지_않는다(be):
    be.responses = [503]
    sender = notifier(be, delays=(5,))
    sender.notify("run-a", "RUNNING")
    assert wait_for(lambda: len(be.received) == 1)
    sender.notify("run-b", "DONE")
    assert wait_for(lambda: len(be.received) == 2, seconds=1.0)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: len(be.received) == 3, seconds=1.0)
    sender.close()
    assert [r["body"] for r in be.received][1:] == [
        {"run_id": "run-b", "status": "DONE"},
        {"run_id": "run-a", "status": "DONE"},
    ]


def test_재시도_중_새_알림이_오면_이전_알림은_멈춘다(be):
    be.responses = [503]
    sender = notifier(be, delays=(0.3, 0.3))
    sender.notify("run-a", "RUNNING")
    assert wait_for(lambda: len(be.received) == 1)
    sender.notify("run-a", "DONE")
    assert wait_for(lambda: len(be.received) == 2)
    time.sleep(0.5)
    sender.close()
    assert [r["body"]["status"] for r in be.received] == ["RUNNING", "DONE"]


def test_BE_INTERNAL_URL이_없으면_만들지_않는다():
    assert RunNotifier.from_env(None, "secret") is None
    assert RunNotifier.from_env("  ", "secret") is None
    with pytest.raises(ValueError, match="BE_INTERNAL_URL"):
        RunNotifier.from_env("127.0.0.1:3000", "secret")


# --- 실행 관리가 알리는 시점 ---


class Alive:
    def __init__(self):
        self.code = None

    def poll(self):
        return self.code

    def kill(self):
        pass

    def stop(self, grace_s):
        pass


def manager_for(tmp_path, be, process, **kwargs):
    return RunManager(
        tmp_path / "runs",
        launch=lambda folder: process,
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
        notifier=notifier(be),
        **kwargs,
    )


S1 = {"input": {"kind": "scenario", "scenario_id": "S1"}}


def statuses(be):
    return [r["body"]["status"] for r in be.received]


def test_시작_단계_종료마다_한_번씩_알린다(tmp_path, be):
    process = Alive()
    manager = manager_for(tmp_path, be, process)
    manager.start({**S1, "run_id": "run-a"})
    folder = manager.folder("run-a")
    # 알림은 같은 실행의 새 알림이 오면 못 보낸 이전 알림을 버리는 최신 우선이다.
    # 이 시험은 단계마다 전달을 확인하고 다음 단계로 넘어가 전송 스레드의 속도에 기대지 않는다.
    assert wait_for(lambda: len(be.received) == 1)
    manager.reap()  # 달라진 것이 없으면 다시 알리지 않는다
    EventLog(folder / "events.jsonl").emit("ROUTING", "경로 결정")
    manager.reap()
    manager.reap()
    assert wait_for(lambda: len(be.received) == 2)
    EventLog(folder / "events.jsonl").emit("VALIDATING", "검증")
    manager.reap()
    assert wait_for(lambda: len(be.received) == 3)
    write_result(folder, "DONE", result="VALIDATED", approvable=False)
    process.code = 0
    manager.reap()
    manager.reap()
    assert wait_for(lambda: len(be.received) == 4)
    manager.close()
    assert statuses(be) == ["QUEUED", "RUNNING", "RUNNING", "DONE"]
    assert {r["body"]["run_id"] for r in be.received} == {"run-a"}


def test_제한_시간을_넘겨_ERROR가_되면_알린다(tmp_path, be):
    now = [0.0]
    manager = manager_for(tmp_path, be, Alive(), timeout=10, clock=lambda: now[0])
    manager.start({**S1, "run_id": "run-a"})
    now[0] = 11
    manager.reap()
    assert wait_for(lambda: statuses(be)[-1:] == ["ERROR"])
    manager.close()


def test_알림이_실패해도_실행_결과는_그대로다(tmp_path):
    process = Alive()
    manager = RunManager(
        tmp_path / "runs",
        launch=lambda folder: process,
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
        notifier=RunNotifier("http://127.0.0.1:1", "secret", delays=(0.01,), log=lambda m: None),
    )
    manager.start({**S1, "run_id": "run-a"})
    write_result(manager.folder("run-a"), "DONE", result="VALIDATED", approvable=False)
    process.code = 0
    view = manager.status("run-a")
    manager.close()
    assert (view["status"], view["result"]) == ("DONE", "VALIDATED")


def test_알림기가_없으면_지금처럼_돈다(tmp_path):
    process = Alive()
    manager = RunManager(
        tmp_path / "runs",
        launch=lambda folder: process,
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    manager.start({**S1, "run_id": "run-a"})
    process.code = 0
    assert manager.status("run-a")["status"] == "ERROR"  # 결과 없이 끝남
    manager.close()
