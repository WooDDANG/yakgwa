"""#166: 시간 초과로 멈춘 유지보수 실행이 키·슬롯 lease를 바로 푼다.

실행 프로세스는 진짜 프로세스로 띄우고, 키 풀과 슬롯 스케줄러는 임시 SQLite 파일을 쓴다.
LLM은 부르지 않는다(실행 프로세스는 키와 슬롯을 쥔 채 기다리기만 한다).
"""

import subprocess
import sys
import textwrap
import time

import pytest

from api.runs import stop_process_group
from core.target import AI
from llm.nvidia_scheduler import (
    AiCallScheduler,
    NvidiaCredential,
    NvidiaKeyPool,
    NvidiaPoolBusyError,
    SlotWaitTimeout,
)

# 키 모양이 아닌 가짜 값(키 원문 노출 검사에 걸리지 않게)
CREDENTIALS = [
    NvidiaCredential("NVIDIA_API_KEY_1", "fake-key-a"),
    NvidiaCredential("NVIDIA_API_KEY_2", "fake-key-b"),
]

# 실행 프로세스: 하네스를 조립하는 동안 슬롯과 키를 쥐고(AI 호출 중) 끝나지 않는다
HOLDING_WORKER = textwrap.dedent(
    """
    import sys, time
    from pathlib import Path
    from llm.nvidia_scheduler import AiCallScheduler, NvidiaCredential, NvidiaKeyPool
    from api import worker

    folder, db = Path(sys.argv[1]), sys.argv[2]
    credentials = [
        NvidiaCredential("NVIDIA_API_KEY_1", "fake-key-a"),
        NvidiaCredential("NVIDIA_API_KEY_2", "fake-key-b"),
    ]

    def make(sources, options, on_stage, resources):
        scheduler = AiCallScheduler(db, limit=2)
        pool = NvidiaKeyPool(db, credentials)
        resources.callback(scheduler.close)
        resources.callback(pool.close)
        with scheduler.acquire(), pool.reserve():
            (folder / "holding").touch()
            time.sleep(60)

    raise SystemExit(worker.serve(folder, make_backend=lambda *_: None, make_collector=make))
    """
)

IGNORES_SIGTERM = (
    "import signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
    "print('ready', flush=True); time.sleep(60)"
)


def wait_for(path, seconds=15):
    deadline = time.monotonic() + seconds
    while not path.exists():
        assert time.monotonic() < deadline, f"{path.name}이 생기지 않았다"
        time.sleep(0.05)


@pytest.fixture
def run_folder(tmp_path):
    folder = tmp_path / "runs" / "slow"
    folder.mkdir(parents=True)
    (folder / "request.json").write_text(
        '{"input": {"kind": "official_sources"}}', encoding="utf-8"
    )
    return folder


def test_a_stopped_worker_releases_only_its_own_key_and_slot_right_away(tmp_path, run_folder):
    db = tmp_path / "scheduler.sqlite3"
    pool = NvidiaKeyPool(db, CREDENTIALS, enable_heartbeat=False)
    scheduler = AiCallScheduler(db, limit=2, enable_heartbeat=False)
    # 다른 실행이 쥔 키와 슬롯
    others_slot = scheduler.acquire(max_wait_s=1)
    others_key = pool.reserve()
    process = subprocess.Popen(
        [sys.executable, "-c", HOLDING_WORKER, str(run_folder), str(db)],
        cwd=AI,
        start_new_session=True,
    )
    try:
        wait_for(run_folder / "holding")
        stop_process_group(process, grace_s=10)
        assert process.returncode is not None and process.returncode > 0  # 강제 종료가 아니다

        # lease 만료(60초)를 기다리지 않고 그 실행의 키와 슬롯을 곧바로 받는다
        freed_key = pool.reserve()
        assert freed_key.name != others_key.name
        freed_slot = scheduler.acquire(max_wait_s=1)

        # 다른 실행이 쥔 키와 슬롯은 그대로다
        with pytest.raises(NvidiaPoolBusyError):
            pool.reserve()
        with pytest.raises(SlotWaitTimeout):
            scheduler.acquire(max_wait_s=0.2)
        # 실행 API가 적은 결과를 덮어쓰지 않도록 실행 프로세스는 결과를 쓰지 않는다
        assert not (run_folder / "result.json").exists()
        for lease in (freed_key, freed_slot, others_key, others_slot):
            lease.release()
    finally:
        process.kill()
        process.wait()
        pool.close()
        scheduler.close()


def test_a_worker_that_does_not_finish_in_time_is_killed(tmp_path):
    process = subprocess.Popen(
        [sys.executable, "-c", IGNORES_SIGTERM],
        stdout=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    try:
        assert process.stdout.readline().strip() == "ready"  # SIGTERM을 무시하게 됐다
        started = time.monotonic()
        stop_process_group(process, grace_s=0.5)
        assert process.returncode == -9
        assert time.monotonic() - started < 5
    finally:
        process.kill()
        process.wait()
