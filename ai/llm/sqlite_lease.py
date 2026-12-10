"""SQLite 공유 저장소와 heartbeat 기반 Lease 추상화."""

from __future__ import annotations

import math
import os
import sqlite3
import threading
import time
from collections.abc import Callable, Mapping
from email.utils import parsedate_to_datetime
from pathlib import Path

DEFAULT_LEASE_MS = 60_000
DEFAULT_HEARTBEAT_MS = 20_000
DEFAULT_WINDOW_MS = 60_000
DEFAULT_REQUESTS_PER_MINUTE = 40
MAX_REQUESTS_PER_MINUTE = 60_000
FORBIDDEN_COOLDOWN_MS = 60 * 60 * 1000
DEFAULT_CONCURRENCY = 1
MAX_CONCURRENCY = 16
DEFAULT_BUSY_TIMEOUT_MS = 5_000
DEFAULT_SCHEDULER_DB = "scheduler.sqlite3"
# 모든 프로세스(점검기·패치 하네스·평가 실행기)가 함께 쓰는 스케줄러 DB. 상태 폴더 옵션
# (`--state-dir` 등)과 무관하게 이 한 곳을 써야 RPM·동시성 한도를 프로세스 사이에 나눈다.
SHARED_SCHEDULER_DB = (
    Path(__file__).resolve().parents[2] / "data" / "snapshots" / "_llm" / DEFAULT_SCHEDULER_DB
)
SCHEDULER_DB_ENV = "AI_SCHEDULER_DB"  # 이 환경 변수를 줄 때만 다른 DB를 쓴다

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS nvidia_account_budget (
    id TEXT PRIMARY KEY,
    cooldown_until INTEGER NOT NULL DEFAULT 0,
    forbidden_until INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    last_selected_at INTEGER NOT NULL DEFAULT 0,
    lease_owner TEXT,
    lease_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS nvidia_account_request (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    started_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nvidia_account_request_account_started
    ON nvidia_account_request (account_id, started_at);

CREATE INDEX IF NOT EXISTS idx_nvidia_account_request_started
    ON nvidia_account_request (started_at);

CREATE TABLE IF NOT EXISTS ai_call_lease (
    id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    concurrency_limit INTEGER NOT NULL,
    lease_until INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_call_lease_state_until
    ON ai_call_lease (state, lease_until);
"""


def scheduler_db_path(environ: Mapping[str, str] | None = None) -> Path:
    """공용 스케줄러 DB 경로: `AI_SCHEDULER_DB`가 있으면 그 값, 없으면 `SHARED_SCHEDULER_DB`."""
    value = (os.environ if environ is None else environ).get(SCHEDULER_DB_ENV, "").strip()
    return Path(value) if value else SHARED_SCHEDULER_DB


def default_concurrency(key_count: int) -> int:
    """`AI_CALL_CONCURRENCY`가 없을 때의 동시성: NVIDIA 키 수 - 1(1..MAX_CONCURRENCY).

    키 하나를 비상용으로 남겨, 다른 키가 429·403으로 쉬는 동안에도 넘어갈 키가 있게 한다.
    """
    return min(max(DEFAULT_CONCURRENCY, key_count - 1), MAX_CONCURRENCY)


def _default_now_ms() -> int:
    return int(time.time() * 1000)


def parse_retry_after_ms(
    value: str | None,
    now_ms: int | None = None,
    default_ms: int = 60_000,
) -> int:
    """HTTP `Retry-After` 헤더(초 숫자 또는 HTTP-date)를 밀리초로 바꾼다."""
    if not value or not value.strip():
        return default_ms
    text = value.strip()
    try:
        seconds = float(text)
    except ValueError:
        seconds = None
    if seconds is not None:
        if math.isfinite(seconds) and seconds >= 0:
            return int(math.ceil(seconds * 1000))
        return default_ms
    try:
        dt = parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        return default_ms
    if dt is None:
        return default_ms
    current = _default_now_ms() if now_ms is None else now_ms
    return max(0, int(dt.timestamp() * 1000) - current)


class SchedulerError(Exception):
    """키 풀·호출 스케줄러 기본 오류."""


class LeaseLostError(SchedulerError):
    """heartbeat 갱신에 실패해 키나 슬롯의 lease를 잃었다(다른 프로세스가 가져갔을 수 있다)."""


class _SqliteStore:
    """SQLite 공유 저장소. 파일 DB는 프로세스 간 공유(WAL), `:memory:`는 단일 연결+잠금."""

    def __init__(self, db_path: Path | str, busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS) -> None:
        self._is_memory = str(db_path) == ":memory:"
        self._db_path = str(db_path)
        self._busy_timeout_ms = busy_timeout_ms
        self._lock = threading.RLock()
        self._memory_conn: sqlite3.Connection | None = None
        if not self._is_memory:
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _open(self) -> sqlite3.Connection:
        if self._is_memory:
            if self._memory_conn is None:
                self._memory_conn = sqlite3.connect(
                    ":memory:",
                    timeout=self._busy_timeout_ms / 1000.0,
                    isolation_level=None,
                    check_same_thread=False,
                )
                self._memory_conn.row_factory = sqlite3.Row
            return self._memory_conn
        conn = sqlite3.connect(
            self._db_path,
            timeout=self._busy_timeout_ms / 1000.0,
            isolation_level=None,
        )
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA busy_timeout = {self._busy_timeout_ms}")
        return conn

    def _init_schema(self) -> None:
        def _setup(conn: sqlite3.Connection) -> None:
            if not self._is_memory:
                conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(_SCHEMA_SQL)

        self._run_with_retry(_setup, immediate=False)

    def _run_with_retry(self, fn: Callable[[sqlite3.Connection], object], *, immediate: bool):
        for attempt in range(4):
            try:
                with self._lock:
                    conn = self._open()
                    try:
                        if immediate:
                            conn.execute("BEGIN IMMEDIATE")
                        try:
                            result = fn(conn)
                        except BaseException:
                            if immediate and conn.in_transaction:
                                conn.execute("ROLLBACK")
                            raise
                        if immediate and conn.in_transaction:
                            conn.execute("COMMIT")
                        return result
                    finally:
                        if not self._is_memory:
                            conn.close()
            except sqlite3.OperationalError as exc:
                msg = str(exc).lower()
                if ("locked" in msg or "busy" in msg) and attempt < 3:
                    time.sleep(0.025 * (attempt + 1))
                    continue
                raise
        raise AssertionError("unreachable")

    def transaction(self, fn: Callable[[sqlite3.Connection], object]):
        return self._run_with_retry(fn, immediate=True)

    def query(self, fn: Callable[[sqlite3.Connection], object]):
        return self._run_with_retry(fn, immediate=False)

    def close(self) -> None:
        with self._lock:
            if self._memory_conn is not None:
                self._memory_conn.close()
                self._memory_conn = None


class Lease:
    """키 예약과 AI 호출 슬롯이 함께 쓰는 lease 손잡이.

    daemon heartbeat 스레드가 lease를 갱신하고, 갱신에 실패하면 `lease_lost`를 켠다.
    해제는 여러 번 불러도 한 번만 일어난다.
    """

    def __init__(
        self,
        *,
        renew_fn: Callable[[], bool],
        clear_fn: Callable[[], None],
        heartbeat_ms: int,
        enable_heartbeat: bool,
        thread_name: str,
    ) -> None:
        self.lease_lost = threading.Event()
        self._stop = threading.Event()
        self._clear_fn = clear_fn
        self._released = False
        self._release_lock = threading.Lock()
        self._thread: threading.Thread | None = None

        if enable_heartbeat and heartbeat_ms > 0:
            interval_s = heartbeat_ms / 1000.0

            def _heartbeat() -> None:
                while not self._stop.wait(interval_s):
                    try:
                        if not renew_fn():
                            self.lease_lost.set()
                            return
                    except Exception:
                        self.lease_lost.set()
                        return

            self._thread = threading.Thread(target=_heartbeat, name=thread_name, daemon=True)
            self._thread.start()

    def raise_if_lost(self) -> None:
        """lease를 잃었으면 LeaseLostError를 낸다."""
        if self.lease_lost.is_set():
            raise LeaseLostError(f"{self!r}의 lease를 잃었다")

    def release(self) -> None:
        with self._release_lock:
            if self._released:
                return
            self._released = True
        self._stop.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.0)
        self._clear_fn()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.release()
