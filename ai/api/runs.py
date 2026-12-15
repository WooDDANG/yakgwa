"""유지보수 실행 API의 실행 관리(#26 2단계).

유지보수 실행 하나는 폴더 하나다(기본은 저장소 루트 reports/runs/<실행 ID>/, Git에는 올리지 않는다).

- run.json: 실행 ID, 만든 시각, 마감 시각(만든 시각 + 제한 시간)
- request.json: 시작 요청(contracts/patch-request.schema.json)
- worker.json: 실행 프로세스를 띄웠다는 표시. 그 프로세스가 남지 않았음을
  확인하면 지운다.
- events.jsonl: 단계 이벤트(시각, 단계, 한국어 메시지)를 한 줄에 하나씩
- result.json: 끝난 뒤의 결과(DONE 또는 ERROR, 실행 결과, 승인 가능 여부, 실행 오류의 까닭)
- <실행 ID>/: 결과 파일. 변경 보고서(report.json)와 로그(logs/)는 끝난 실행마다, 수정안
  (proposal.json, patch.diff, files/)은 미검증·검증 실패일 때만 있다.

실행은 별도 프로세스(python -m api.worker <실행 폴더>)가 맡고, 동시에 최대 max_runs개
(환경 변수 AI_MAX_CONCURRENT_RUNS, 1..16, 기본 1)를 받는다. 상한에 닿으면 대기시키지 않고
거절한다(Busy, HTTP 409). BE는 상한을 두지 않고, 409는 BE가 맞는 오류로 처리한다.
실행마다 상태·제한
시간·종료·정리가 따로여서 한 실행의 실패가 다른 실행을 멈추지 않는다.

- 제한 시간을 넘기면 ERROR를 적고 그 프로세스를 멈춘다. 프로세스에는
  먼저 SIGTERM으로 쥔 키·슬롯 lease를 풀 기회(STOP_GRACE초)를 주고, 그 안에 끝나지 않으면
  SIGKILL로 멈춘다(그때 lease는 만료로만 풀린다). 마감 시각을 넘겨 끝난 실행도 결과를 버리고
  ERROR로 적는다(감시 주기 사이에 끝났더라도).
- 하네스가 끝날 때는 진행 중인 실행의 프로세스(그룹)를 곧바로 SIGKILL로 멈춘다.
  다시 시작할 때는 끝나지 않은 채
  남은 실행의 프로세스를 찾아 멈추고 ERROR로 닫는다.
- 프로세스가 남지 않았음을 확인하지 못하면(ps에 묻지 못함) 그 실행은 확인될 때까지 상한을
  계산할 때 진행 중으로 센다(상한 1이면 확인될 때까지 새 실행을 받지 않는다).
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
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from api.notify import RunNotifier
from api.planning import request_target
from checker.pipeline import now_utc
from core.target import AI, REPO
from patcher.proposal import HAS_PROPOSAL, STATUS_KO

RUNS = REPO / "reports" / "runs"
RUN_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
DEFAULT_MAX_RUNS = 1
MAX_RUNS_LIMIT = 16
DEFAULT_TIMEOUT = 15 * 60  # 초(실행마다 제한 시간, 기본 15분)
STOP_GRACE = 10  # 초(제한 시간을 넘긴 실행 프로세스가 키·슬롯 lease를 풀고 끝나기를 기다리는 시간)
TIME = "%Y-%m-%dT%H:%M:%SZ"  # now_utc()의 꼴
WORKER_FILE = "worker.json"
STAGES = (
    "CHECKING_SOURCES",
    "ROUTING",
    "RESEARCHING",
    "BASELINE",
    "DATA_PATCH",
    "CODE_PATCH",
    "VALIDATING",
    "EVALUATING",
)


def max_runs_from_env(value: str | None) -> int:
    """AI_MAX_CONCURRENT_RUNS(정수 1..16, 없으면 1). 아니면 ValueError."""
    if not value or not value.strip():
        return DEFAULT_MAX_RUNS
    text = value.strip()
    if not text.isdigit() or not 1 <= int(text) <= MAX_RUNS_LIMIT:
        raise ValueError(f"AI_MAX_CONCURRENT_RUNS는 1..{MAX_RUNS_LIMIT}의 정수여야 한다: {value!r}")
    return int(text)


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
    record: dict | None = None,
) -> None:
    """record: 실행 기록(대상, 요청 종류, 기준 커밋, 대상 지문, 항목별 처리 결과)."""
    write_json(
        folder / "result.json",
        {
            "status": status,
            "finished_at": now_utc(),
            "result": result,
            "approvable": approvable,
            "error": error,
            **({"record": record} if record else {}),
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
    purpose, target = request_target(request)
    record = (result or {}).get("record") or {}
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
        "purpose": purpose,
        "target": target,
        "base_commit": record.get("base_commit"),
        "base_fingerprint": record.get("base_fingerprint"),
        "delta_results": record.get("delta_results", []),
    }


def worker_processes(folder: Path) -> set[tuple[int, int]] | None:
    """이 실행 폴더를 맡은 실행 프로세스들의 (PID, 프로세스 그룹). ps를 쓰지 못하면 None.

    PID는 다시 쓰일 수 있어 번호를 기록해 두지 않고 명령줄(… -m api.worker <실행 폴더>)로
    찾는다. 멈춘 프로세스(<defunct>)는 명령줄이 없어 세지 않는다.
    """
    marker = f" api.worker {folder}"  # 앞의 공백: 다른 이름의 끝과 겹치지 않게
    try:
        found = subprocess.run(
            ["ps", "-A", "-ww", "-o", "pid=,pgid=,args="],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if found.returncode != 0:
        return None
    processes = set()
    for line in found.stdout.splitlines():
        parts = line.split(None, 2)
        if len(parts) == 3 and parts[2].endswith(marker):
            processes.add((int(parts[0]), int(parts[1])))
    return processes


def stop_worker_group(folder: Path) -> bool:
    """이 실행 폴더를 맡은 실행 프로세스가 남아 있으면 멈춘다.

    실행 API가 띄운 실행 프로세스는 자기 그룹의 맨 앞이라 그룹째 멈추고, 아니면 그 프로세스만
    멈춘다. 남은 것이 없음을 확인하면 True, 확인하지 못하면 False.
    """
    for _ in range(50):  # 0.1초씩 기다리며 약 5초까지
        processes = worker_processes(folder)
        if processes is None:
            return False
        if not processes:
            return True
        for pid, pgid in processes:
            try:
                if pid == pgid:
                    os.killpg(pgid, signal.SIGKILL)
                else:
                    os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            except PermissionError:
                return False
        time.sleep(0.1)
    return False


def stop_process_group(popen: subprocess.Popen, grace_s: float) -> None:
    """자기 그룹의 맨 앞인 프로세스를 그룹째 멈춘다.

    먼저 SIGTERM으로 정리할 기회(쥔 키·슬롯 lease 풀기)를 주고, grace_s초 안에 끝나지 않으면
    SIGKILL로 멈춘다. 그때 그 lease는 만료로만 풀린다.
    """
    try:
        os.killpg(popen.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        popen.wait(timeout=grace_s)
        return
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(popen.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    popen.wait(timeout=30)


class WorkerProcess:
    """실행 프로세스. 자기 세션(프로세스 그룹)에서 돌아 그룹째 멈출 수 있다."""

    def __init__(self, folder: Path) -> None:
        with (folder / "worker.log").open("ab") as log:
            self.popen = subprocess.Popen(
                [sys.executable, "-m", "api.worker", str(folder)],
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

    def stop(self, grace_s: float) -> None:
        stop_process_group(self.popen, grace_s)


class Busy(Exception):
    """동시 실행 상한에 닿았다. running: 자리를 차지한 실행 ID들(진행 중 + 정리 미확인)."""

    def __init__(self, running: list[str], message: str | None = None) -> None:
        ids = ", ".join(running)
        super().__init__(message or f"동시 실행 상한에 닿았다. 진행 중인 실행: {ids}")
        self.running = running


class Duplicate(Exception):
    pass


class UnknownRun(Exception):
    pass


class RunNotFinished(Exception):
    """실행이 아직 끝나지 않아 산출물이 없다(QUEUED·RUNNING)."""

    def __init__(self, status: str) -> None:
        super().__init__(f"실행이 아직 끝나지 않았다({status})")
        self.status = status


class RunErrored(Exception):
    """실행 오류(ERROR)로 끝난 실행에는 변경 보고서와 수정안이 없다."""

    def __init__(self) -> None:
        super().__init__("실행 오류로 끝난 실행에는 변경 보고서와 수정안이 없다")


class NoProposal(Exception):
    """실행 결과가 수정안을 만들지 않는 결과라 수정안이 없다."""

    def __init__(self, result: str) -> None:
        super().__init__(
            f"수정안이 없는 실행 결과다({STATUS_KO[result]}). "
            "수정안은 검증 통과와 검증 실패에만 있다"
        )
        self.result = result


class ArtifactMissing(Exception):
    """끝난 실행에 있어야 할 산출물 파일이 디스크에 없다."""

    def __init__(self, name: str) -> None:
        super().__init__(f"결과 파일이 없다: {name}")
        self.name = name


class RunManager:
    """유지보수 실행을 시작하고 상태를 알려 준다. 동시에 max_runs개까지, 실행마다 제한 시간."""

    def __init__(
        self,
        root: Path = RUNS,
        timeout: float = DEFAULT_TIMEOUT,
        launch: Callable[[Path], Any] = WorkerProcess,
        stop_worker: Callable[[Path], bool] = stop_worker_group,
        clock: Callable[[], float] = time.monotonic,
        stop_grace: float = STOP_GRACE,
        notifier: RunNotifier | None = None,
        max_runs: int = DEFAULT_MAX_RUNS,
    ) -> None:
        if not 1 <= max_runs <= MAX_RUNS_LIMIT:
            raise ValueError(f"max_runs는 1..{MAX_RUNS_LIMIT}이어야 한다: {max_runs}")
        self.max_runs = max_runs
        self.root = root
        self._notifier = notifier
        # 실행 ID → 마지막으로 알린 (상태, 이벤트 수)
        self._announced: dict[str, tuple[str, int]] = {}
        self.timeout = timeout
        self.stop_grace = stop_grace
        self._launch = launch
        # 실행 폴더를 맡은 실행 프로세스를 멈추고, 남은 것이 없음을 확인하면 True
        self._stop_worker = stop_worker
        self._clock = clock
        self._lock = threading.Lock()
        # 실행 ID → (실행 프로세스, 시작 시각)
        self._running: dict[str, tuple[Any, float]] = {}
        # 정리를 확인하지 못한 실행 → 그 실행 프로세스가 끝난 것은 확인했는가
        self._unsettled: dict[str, bool] = {}
        self.root.mkdir(parents=True, exist_ok=True)
        self._recover()

    def _recover(self) -> None:
        """다시 시작했을 때: 끝나지 않았거나 정리를 확인하지 못한 채 남은 실행을 정리한다."""
        for folder in sorted(self.root.iterdir()):
            if not (folder / "run.json").exists():
                continue
            if (folder / "result.json").exists() and not (folder / WORKER_FILE).exists():
                continue  # 끝나고 정리까지 확인한 실행
            self._finish(folder.name, "하네스가 다시 시작되어 실행이 중단됐다", worker_gone=False)
            self._announce(folder.name)

    def start(self, request: dict) -> dict:
        with self._lock:
            self._reap()
            # 정리를 확인하지 못한 실행은 프로세스가 남았을 수 있어 자리를 차지한 것으로 센다
            occupied = sorted({*self._running, *self._unsettled})
            if len(occupied) >= self.max_runs:
                if not self._running:
                    left = ", ".join(occupied)
                    raise Busy(
                        occupied,
                        f"이전 실행({left})의 실행 프로세스가 남지 않았는지 확인하지 "
                        "못해 새 실행을 받지 않는다",
                    )
                raise Busy(occupied)
            run_id = request.get("run_id") or new_run_id()
            if not RUN_ID.fullmatch(run_id):
                raise ValueError(f"실행 ID 형식이 아니다: {run_id!r}")
            folder = self.root / run_id
            if folder.exists():
                raise Duplicate(run_id)
            folder.mkdir(parents=True)
            deadline = datetime.now(UTC) + timedelta(seconds=self.timeout)
            meta = {"run_id": run_id, "created_at": now_utc(), "deadline_at": f"{deadline:{TIME}}"}
            write_json(folder / "run.json", meta)
            write_json(folder / "request.json", request)
            write_json(folder / WORKER_FILE, {"launched_at": now_utc()})
            try:
                process = self._launch(folder)
            except OSError as exc:
                write_result(folder, "ERROR", error=f"실행 프로세스를 시작하지 못했다: {exc}")
                (folder / WORKER_FILE).unlink(missing_ok=True)
                raise
            self._running[run_id] = (process, self._clock())
            self._announce(run_id)
        return self.status(run_id)

    def _announce(self, run_id: str) -> None:
        """상태나 단계(이벤트 수)가 마지막으로 알린 때와 달라졌으면 BE에 알린다(#187)."""
        if self._notifier is None:
            return
        try:
            view = run_view(self.root / run_id)
            seen = (view["status"], len(view["events"]))
            if self._announced.get(run_id) == seen:
                return
            self._announced[run_id] = seen
            self._notifier.notify(run_id, view["status"])
            if view["status"] in ("DONE", "ERROR"):
                self._announced.pop(run_id, None)  # 끝난 실행은 더 알릴 것이 없다
        except Exception as exc:  # noqa: BLE001 - 알림은 실행 관리에 번지지 않는다
            print(f"BE 알림 준비 중 오류({run_id}): {type(exc).__name__}", flush=True)

    def reap(self) -> None:
        """끝난 실행을 정리하고, 제한 시간을 넘긴 실행을 멈춘다(감시 스레드가 주기적으로 부른다)."""
        with self._lock:
            self._reap()

    def close(self) -> None:
        """하네스가 끝날 때: 진행 중인 실행의 프로세스를 멈추고 ERROR로 닫는다."""
        with self._lock:
            self._reap()
            for run_id, (process, _) in sorted(self._running.items()):
                try:
                    process.kill()
                    self._finish(run_id, "하네스가 종료되어 실행을 멈췄다", worker_gone=True)
                    self._running.pop(run_id, None)
                    self._announce(run_id)
                except Exception as exc:  # noqa: BLE001 - 한 실행의 실패가 다른 실행 종료를 막지 않는다
                    print(f"실행 종료 중 오류({run_id}): {type(exc).__name__}", flush=True)
        if self._notifier is not None:
            self._notifier.close()

    def _reap(self) -> None:
        """실행마다 따로 정리한다. 한 실행에서 오류가 나도 다른 실행은 계속 살핀다."""
        for run_id, worker_gone in sorted(self._unsettled.items()):
            self._isolated(run_id, self._settle, run_id, worker_gone)
        for run_id in sorted(self._running):
            self._isolated(run_id, self._reap_one, run_id)

    @staticmethod
    def _isolated(run_id: str, work: Callable[..., None], *args: Any) -> None:
        try:
            work(*args)
        except Exception as exc:  # noqa: BLE001 - 다음 감시 때 이 실행을 다시 살핀다
            print(f"실행 감시 중 오류({run_id}): {type(exc).__name__}", flush=True)

    def _reap_one(self, run_id: str) -> None:
        process, started = self._running[run_id]
        code = process.poll()
        if code is None and self._clock() - started <= self.timeout:
            self._announce(run_id)
            return  # 아직 실행 중이다
        if code is None:
            error = f"제한 시간({self.timeout / 60:g}분)을 넘겨 멈췄다"
            # 결과를 먼저 적어, 정리하며 끝나는 실행 프로세스가 결과를 덮어쓰지 않게 한다
            if read_json(self.root / run_id / "result.json") is None:
                write_result(self.root / run_id, "ERROR", error=error)
            process.stop(self.stop_grace)
        else:
            error = f"실행 프로세스가 결과 없이 끝났다(종료 코드 {code})"
        self._finish(run_id, error, worker_gone=True)
        self._running.pop(run_id, None)
        self._announce(run_id)

    def _finish(self, run_id: str, error: str, worker_gone: bool) -> None:
        """실행을 닫는다.

        결과가 없으면 error로 ERROR를 적는다. 마감 시각을 넘겨 끝났으면 결과를 버리고 ERROR로
        적는다. 그다음 남은 실행 프로세스를 정리한다.
        """
        folder = self.root / run_id
        result = read_json(folder / "result.json")
        if result is None:
            write_result(folder, "ERROR", error=error)
        elif result["status"] == "DONE" and self._past_deadline(folder, result):
            minutes = f"{self.timeout / 60:g}"
            write_result(folder, "ERROR", error=f"제한 시간({minutes}분)을 넘겨 끝났다")
        self._settle(run_id, worker_gone)

    @staticmethod
    def _past_deadline(folder: Path, result: dict) -> bool:
        deadline = (read_json(folder / "run.json") or {}).get("deadline_at")
        finished = result.get("finished_at")
        return bool(deadline and finished) and (
            datetime.fromisoformat(finished) > datetime.fromisoformat(deadline)
        )

    def _settle(self, run_id: str, worker_gone: bool) -> None:
        """실행 프로세스가 남지 않았음을 확인한다(남았으면 멈춘다).

        확인하면 worker.json을 지운다. 확인하지 못하면 확인될 때까지 새 실행을 받지 않는다.
        """
        folder = self.root / run_id
        worker_ok = worker_gone or self._stop_worker(folder)
        if worker_ok:
            (folder / WORKER_FILE).unlink(missing_ok=True)
            self._unsettled.pop(run_id, None)
        else:
            self._unsettled[run_id] = worker_ok

    def folder(self, run_id: str) -> Path:
        folder = self.root / run_id
        if not RUN_ID.fullmatch(run_id) or not (folder / "run.json").exists():
            raise UnknownRun(run_id)
        return folder

    def status(self, run_id: str) -> dict:
        self.reap()
        return run_view(self.folder(run_id))

    def output_folder(self, run_id: str) -> Path:
        """실행의 결과 파일 폴더(변경 보고서와, 있으면 수정안)."""
        return self.folder(run_id) / run_id

    def artifact(self, run_id: str, name: str) -> Path:
        """끝난 실행의 산출물 파일 경로. 접근할 수 없으면 도메인 예외를 올린다.

        변경 보고서(report.json)는 끝난 실행(DONE)마다 있고, 수정안(proposal.json, patch.diff)은
        실행 결과가 미검증이나 검증 실패일 때만 있다(용어집).
        UnknownRun: 그런 실행이 없다. RunNotFinished: 아직 끝나지 않았다. RunErrored: 실행
        오류로 끝났다. NoProposal: 수정안이 없는 실행 결과다. ArtifactMissing: 파일이 없다.
        """
        run = self.status(run_id)
        if run["status"] in ("QUEUED", "RUNNING"):
            raise RunNotFinished(run["status"])
        if run["status"] == "ERROR":
            raise RunErrored
        if name not in ("report.json", "source-checks.json") and run["result"] not in HAS_PROPOSAL:
            raise NoProposal(run["result"])
        path = self.output_folder(run_id) / name
        if not path.is_file():
            raise ArtifactMissing(name)
        return path
