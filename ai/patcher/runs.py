"""유지보수 실행 API의 실행 관리(#26 2단계).

유지보수 실행 하나는 폴더 하나다(기본은 저장소 루트 reports/runs/<실행 ID>/, Git에는 올리지 않는다).

- run.json: 실행 ID와 만든 시각
- request.json: 시작 요청(contracts/patch-request.schema.json)
- events.jsonl: 단계 이벤트(시각, 단계, 한국어 메시지)를 한 줄에 하나씩
- result.json: 끝난 뒤의 결과(DONE 또는 ERROR, 실행 결과, 승인 가능 여부, 실행 오류의 까닭)
- <실행 ID>/: 수정안 폴더(proposal.json, patch.diff, report.md, logs/)

실행은 별도 프로세스(python -m patcher.worker <실행 폴더>)가 맡는다. 제한 시간을 넘기면 그
프로세스와 그 실행의 검증 컨테이너를 멈추고 ERROR로 끝낸다. 한 번에 한 실행만 받는다(ADR-0005).
"""

from __future__ import annotations

import json
import os
import re
import secrets
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

from patcher.harness import now_utc
from patcher.runner import kill_containers
from patcher.target import AI, REPO

RUNS = REPO / "reports" / "runs"
RUN_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
DEFAULT_TIMEOUT = 15 * 60  # 초(실행마다 제한 시간, 기본 15분)
STAGES = (
    "CHECKING_SOURCES",
    "ROUTING",
    "BASELINE",
    "DATA_PATCH",
    "CODE_PATCH",
    "VALIDATING",
    "EVALUATING",
)


def container_prefix(run_id: str) -> str:
    """실행의 검증 컨테이너 이름 앞부분(제한 시간을 넘기면 이것으로 찾아 멈춘다)."""
    return f"yakgwa-runner-{run_id}-"


def new_run_id() -> str:
    return f"run-{datetime.now(UTC):%Y%m%d-%H%M%S}-{secrets.token_hex(2)}"


def write_json(path: Path, data) -> None:
    """읽는 쪽이 반쯤 쓴 파일을 보지 않도록 임시 파일에 쓴 뒤 바꾼다."""
    temp = path.with_name(f".{path.name}.tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    temp.replace(path)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def write_result(
    folder: Path,
    status: str,
    result: str | None = None,
    approvable: bool | None = None,
    error: str | None = None,
) -> None:
    write_json(
        folder / "result.json",
        {
            "status": status,
            "finished_at": now_utc(),
            "result": result,
            "approvable": approvable,
            "error": error,
        },
    )


class EventLog:
    """단계 이벤트를 events.jsonl에 한 줄씩 더한다(실행 프로세스가 쓴다)."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def emit(self, stage: str, message_ko: str) -> None:
        if stage not in STAGES:
            raise ValueError(f"모르는 단계: {stage}")
        line = json.dumps({"at": now_utc(), "stage": stage, "message_ko": message_ko})
        with self.path.open("a", encoding="utf-8") as file:
            file.write(line + "\n")


def read_events(path: Path) -> list[dict]:
    if not path.exists():
        return []
    events = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            events.append(json.loads(line))
        except ValueError:
            continue  # 쓰는 중인 마지막 줄
    return events


def run_view(folder: Path) -> dict:
    """실행 폴더 → 유지보수 실행 상태(contracts/maintenance-run.schema.json)."""
    meta = read_json(folder / "run.json") or {}
    request = read_json(folder / "request.json") or {}
    events = read_events(folder / "events.jsonl")
    result = read_json(folder / "result.json")
    if result:
        status = result["status"]
    elif events:
        status = "RUNNING"
    else:
        status = "QUEUED"
    return {
        "run_id": folder.name,
        "status": status,
        "stage": events[-1]["stage"] if events and status == "RUNNING" else None,
        "events": events,
        "input_kind": (request.get("input") or {}).get("kind"),
        "created_at": meta.get("created_at"),
        "started_at": events[0]["at"] if events else None,
        "finished_at": result["finished_at"] if result else None,
        "result": result.get("result") if result else None,
        "approvable": result.get("approvable") if result else None,
        "error": result.get("error") if result else None,
    }


class Process(Protocol):
    def poll(self) -> int | None: ...

    def kill(self) -> None: ...


class WorkerProcess:
    """실행 프로세스. 자기 프로세스 그룹에서 돌아 제한 시간에 그룹째 멈출 수 있다."""

    def __init__(self, folder: Path) -> None:
        with (folder / "worker.log").open("ab") as log:
            self.popen = subprocess.Popen(
                [sys.executable, "-m", "patcher.worker", str(folder)],
                cwd=AI,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )

    def poll(self) -> int | None:
        return self.popen.poll()

    def kill(self) -> None:
        try:
            os.killpg(self.popen.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        self.popen.wait(timeout=30)


class Busy(Exception):
    def __init__(self, running: str) -> None:
        super().__init__(f"다른 유지보수 실행({running})이 진행 중이다")
        self.running = running


class Duplicate(Exception):
    pass


class UnknownRun(Exception):
    pass


class RunManager:
    """유지보수 실행을 시작하고 상태를 알려 준다. 한 번에 한 실행, 실행마다 제한 시간."""

    def __init__(
        self,
        root: Path = RUNS,
        timeout: float = DEFAULT_TIMEOUT,
        launch: Callable[[Path], Process] = WorkerProcess,
        cleanup: Callable[[str], object] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.root = root
        self.timeout = timeout
        self._launch = launch
        self._cleanup = cleanup or (lambda run_id: kill_containers(container_prefix(run_id)))
        self._clock = clock
        self._lock = threading.Lock()
        self._running: tuple[str, Process, float] | None = None
        self.root.mkdir(parents=True, exist_ok=True)
        self._close_abandoned()

    def _close_abandoned(self) -> None:
        """하네스가 다시 시작됐을 때 끝나지 않은 채 남은 실행은 ERROR로 닫는다."""
        for folder in sorted(self.root.iterdir()):
            if (folder / "request.json").exists() and not (folder / "result.json").exists():
                write_result(folder, "ERROR", error="하네스가 다시 시작되어 실행이 중단됐다")

    @property
    def running(self) -> str | None:
        with self._lock:
            self._reap()
            return self._running[0] if self._running else None

    def start(self, request: dict) -> dict:
        with self._lock:
            self._reap()
            if self._running is not None:
                raise Busy(self._running[0])
            run_id = request.get("run_id") or new_run_id()
            if not RUN_ID.fullmatch(run_id):
                raise ValueError(f"실행 ID 형식이 아니다: {run_id!r}")
            folder = self.root / run_id
            if folder.exists():
                raise Duplicate(run_id)
            folder.mkdir(parents=True)
            write_json(folder / "run.json", {"run_id": run_id, "created_at": now_utc()})
            write_json(folder / "request.json", request)
            try:
                process = self._launch(folder)
            except OSError as exc:
                write_result(folder, "ERROR", error=f"실행 프로세스를 시작하지 못했다: {exc}")
                raise
            self._running = (run_id, process, self._clock())
        return self.status(run_id)

    def reap(self) -> None:
        """끝난 실행을 정리하고, 제한 시간을 넘긴 실행을 멈춘다(감시 스레드가 주기적으로 부른다)."""
        with self._lock:
            self._reap()

    def _reap(self) -> None:
        if self._running is None:
            return
        run_id, process, started = self._running
        folder = self.root / run_id
        code = process.poll()
        if code is not None:
            if not (folder / "result.json").exists():
                error = f"실행 프로세스가 결과 없이 끝났다(종료 코드 {code})"
                write_result(folder, "ERROR", error=error)
            self._running = None
        elif self._clock() - started > self.timeout:
            process.kill()
            self._cleanup(run_id)
            if not (folder / "result.json").exists():
                minutes = f"{self.timeout / 60:g}"
                write_result(folder, "ERROR", error=f"제한 시간({minutes}분)을 넘겨 멈췄다")
            self._running = None

    def folder(self, run_id: str) -> Path:
        folder = self.root / run_id
        if not RUN_ID.fullmatch(run_id) or not (folder / "run.json").exists():
            raise UnknownRun(run_id)
        return folder

    def status(self, run_id: str) -> dict:
        self.reap()
        return run_view(self.folder(run_id))

    def proposal_folder(self, run_id: str) -> Path | None:
        """끝난 실행의 수정안 폴더(수정안이 없으면 None)."""
        folder = self.folder(run_id)
        proposal = folder / run_id
        return proposal if (proposal / "proposal.json").exists() else None
