"""NVIDIA 멀티키 풀(NvidiaKeyPool)과 프로세스 간 FIFO AI 호출 스케줄러(AiCallScheduler).

까닭(GGADDAK) 백엔드의 `NvidiaKeyPool`·`AiCallScheduler` 설계를 Python 표준 라이브러리
`sqlite3`만으로 옮겨, `checker`·`patcher`·`evaluation` 등 여러 프로세스가 동시에 돌아도
같은 SQLite 파일로 키 잠금·RPM 예산·동시성 슬롯을 원자적으로 공유한다.

- 키 값 자체는 DB에 저장하지 않고 SHA-256 해시만 식별자로 쓴다.
- `NVIDIA_API_KEY_1`~`NVIDIA_API_KEY_N`이 하나라도 있으면 번호가 붙은 키만 쓰고, 없으면
  단일 `NVIDIA_API_KEY`를 쓴다(중복 키는 제거).
- 키마다 최근 60초 슬라이딩 윈도우 RPM(기본 40)과 lease·heartbeat를 관리한다.
- 401은 해당 키 영구 비활성화, 403은 1시간 쿨다운(남은 키가 모두 403이면 즉시 중단),
  429는 `Retry-After`(기본 60초) 쿨다운 뒤 다른 키로 전환한다.
- `AiCallScheduler`는 프로세스 간 FIFO 대기열과 동시성 상한(`AI_CALL_CONCURRENCY`)을 강제한다.
  설정이 없으면 키 수 - 1(최소 1)이고, 남는 키 하나는 비상용이다(`default_concurrency`).
"""

from __future__ import annotations

import hashlib
import math
import os
import re
import sqlite3
import threading
import time
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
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


def scheduler_db_path(environ: Mapping[str, str] | None = None) -> Path:
    """공용 스케줄러 DB 경로: `AI_SCHEDULER_DB`가 있으면 그 값, 없으면 `SHARED_SCHEDULER_DB`."""
    value = (os.environ if environ is None else environ).get(SCHEDULER_DB_ENV, "").strip()
    return Path(value) if value else SHARED_SCHEDULER_DB


_NUMBERED_KEY_RE = re.compile(r"^NVIDIA_API_KEY_([1-9][0-9]*)$")

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS nvidia_account_budget (
    id TEXT PRIMARY KEY,
    next_request_at INTEGER NOT NULL DEFAULT 0,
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


def default_concurrency(key_count: int) -> int:
    """`AI_CALL_CONCURRENCY`가 없을 때의 동시성: NVIDIA 키 수 - 1(1..MAX_CONCURRENCY).

    키 하나를 비상용으로 남겨, 다른 키가 429·403으로 쉬는 동안에도 넘어갈 키가 있게 한다.
    """
    return min(max(DEFAULT_CONCURRENCY, key_count - 1), MAX_CONCURRENCY)


def _default_now_ms() -> int:
    return int(time.time() * 1000)


@dataclass(frozen=True)
class NvidiaCredential:
    name: str
    api_key: str

    def __repr__(self) -> str:
        return f"NvidiaCredential(name={self.name!r}, api_key='[REDACTED]')"


def credential_id(api_key: str) -> str:
    """API 키의 SHA-256 해시(DB 저장용 식별자)."""
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def load_nvidia_credentials(env: Mapping[str, str]) -> list[NvidiaCredential]:
    """환경 값 사전에서 NVIDIA API 키 목록을 읽는다.

    `NVIDIA_API_KEY_1`, `NVIDIA_API_KEY_2`, ... 중 하나라도 값이 있으면 번호 붙은 키만
    번호 오름차순으로 쓰고, 없으면 `NVIDIA_API_KEY`를 쓴다. 값이 같은 중복 키는 제거한다.
    """
    numbered: list[tuple[int, str]] = []
    for name in env:
        match = _NUMBERED_KEY_RE.match(name)
        if match:
            numbered.append((int(match.group(1)), name))
    numbered.sort(key=lambda item: item[0])
    numbered_names = [name for _, name in numbered]
    has_numbered = any(env.get(name, "").strip() for name in numbered_names)
    names = numbered_names if has_numbered else ["NVIDIA_API_KEY"]

    seen: set[str] = set()
    result: list[NvidiaCredential] = []
    for name in names:
        api_key = env.get(name, "").strip()
        if not api_key or api_key in seen:
            continue
        seen.add(api_key)
        result.append(NvidiaCredential(name=name, api_key=api_key))
    return result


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


class NvidiaAllKeysAuthError(SchedulerError):
    """설정된 모든 NVIDIA API 키가 401로 비활성화되었다."""


class NvidiaAllKeysForbiddenError(SchedulerError):
    """남은 모든 NVIDIA API 키가 403 권한 쿨다운 중이다."""

    def __init__(self, message: str, retry_after_ms: int) -> None:
        super().__init__(message)
        self.retry_after_ms = max(1, retry_after_ms)


class NvidiaPoolBusyError(SchedulerError):
    """모든 NVIDIA API 키가 사용 중이거나 RPM·쿨다운 대기 중이다."""

    def __init__(self, message: str, retry_after_ms: int) -> None:
        super().__init__(message)
        self.retry_after_ms = max(1, retry_after_ms)


class SlotWaitTimeout(SchedulerError):
    """AI 호출 슬롯을 대기 상한 안에 받지 못했다."""


class KeyRejected(Exception):
    """키 하나로 보낸 요청이 키 때문에 거절됐다(`KEY_STATUSES`의 HTTP 상태).

    `run_with_key`의 `work`가 던진다. 무엇을 할지(키를 끌지, 쉬게 할지, 다른 키로 바꿀지)는
    키 풀이 정한다.
    """

    def __init__(self, status: int, message: str, *, retry_after: str | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


class KeyPoolGaveUp(SchedulerError):
    """키 풀이 이 요청을 더 보내지 않기로 했다.

    `key_problem`이 참이면 키나 계정의 문제(모든 키가 401·403)라 이번 실행에서 NVIDIA를 다시
    부르지 않는다. 거짓이면 한도·대기 때문이라 다른 모델은 불러도 된다.
    """

    def __init__(self, message: str, *, key_problem: bool) -> None:
        super().__init__(message)
        self.key_problem = key_problem


@dataclass(frozen=True)
class _KeyPolicy:
    """키가 거절당했을 때의 처리(상태 코드마다 하나)."""

    disable: bool  # 키를 끈다(다시 켜지 않는다)
    forbid: bool  # 모델 권한 쿨다운(forbidden_cooldown_ms)을 건다
    cooldown_from_retry_after: bool  # Retry-After만큼 쉬게 한다
    key_problem: bool  # 다 써도 안 되면 키·계정 문제다


# 키 거절 정책 표: 401·403·429의 처리는 여기에서만 정한다
_KEY_POLICIES: dict[int, _KeyPolicy] = {
    401: _KeyPolicy(disable=True, forbid=False, cooldown_from_retry_after=False, key_problem=True),
    403: _KeyPolicy(disable=False, forbid=True, cooldown_from_retry_after=False, key_problem=True),
    429: _KeyPolicy(disable=False, forbid=False, cooldown_from_retry_after=True, key_problem=False),
}
KEY_STATUSES = frozenset(_KEY_POLICIES)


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


class LeaseLostError(SchedulerError):
    """heartbeat 갱신에 실패해 키나 슬롯의 lease를 잃었다(다른 프로세스가 가져갔을 수 있다)."""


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


class NvidiaReservation(Lease):
    """예약된 NVIDIA API 키의 lease."""

    def __init__(self, *, name: str, api_key: str, owner: str, **lease) -> None:
        super().__init__(**lease)
        self.name = name
        self.api_key = api_key
        self.owner = owner

    def __repr__(self) -> str:
        return f"NvidiaReservation(name={self.name!r}, owner={self.owner!r}, api_key='[REDACTED]')"


class NvidiaKeyPool:
    """SQLite 공유 저장소에서 NVIDIA 키 lease와 최근 60초 RPM 예산을 원자적으로 예약한다."""

    def __init__(
        self,
        db_path: Path | str,
        credentials: Sequence[NvidiaCredential],
        *,
        requests_per_minute: int = DEFAULT_REQUESTS_PER_MINUTE,
        lease_ms: int = DEFAULT_LEASE_MS,
        heartbeat_ms: int = DEFAULT_HEARTBEAT_MS,
        window_ms: int = DEFAULT_WINDOW_MS,
        forbidden_cooldown_ms: int = FORBIDDEN_COOLDOWN_MS,
        rate_limit_retries: int = 2,
        now_ms: Callable[[], int] = _default_now_ms,
        monotonic: Callable[[], float] = time.monotonic,  # 대기 상한을 재는 시계(초)
        enable_heartbeat: bool = True,
    ) -> None:
        if (
            not isinstance(requests_per_minute, int)
            or isinstance(requests_per_minute, bool)
            or requests_per_minute < 1
            or requests_per_minute > MAX_REQUESTS_PER_MINUTE
        ):
            raise ValueError(
                f"NVIDIA_REQUESTS_PER_MINUTE은 1..{MAX_REQUESTS_PER_MINUTE} 정수여야 한다"
            )
        deduped: dict[str, NvidiaCredential] = {}
        for cred in credentials:
            if cred.api_key.strip():
                cid = credential_id(cred.api_key)
                deduped.setdefault(cid, NvidiaCredential(cred.name, cred.api_key.strip()))
        if not deduped:
            raise ValueError("설정된 NVIDIA API 키가 없다")
        self._store = _SqliteStore(db_path)
        self._keys = deduped
        self.requests_per_minute = requests_per_minute
        self.lease_ms = lease_ms
        self.heartbeat_ms = heartbeat_ms
        self.window_ms = window_ms
        self.forbidden_cooldown_ms = forbidden_cooldown_ms
        self.rate_limit_retries = rate_limit_retries
        self._now_ms = now_ms
        self._monotonic = monotonic
        self._enable_heartbeat = enable_heartbeat

    def close(self) -> None:
        self._store.close()

    def redact(self, text: str) -> str:
        """글에 든 이 풀의 키를 모두 `[REDACTED]`로 가린다(키 목록은 밖에 내주지 않는다)."""
        for cred in self._keys.values():
            text = text.replace(cred.api_key, "[REDACTED]")
        return text

    def reserve(self) -> NvidiaReservation:
        ids = list(self._keys.keys())
        placeholders = ",".join("?" for _ in ids)
        owner = str(uuid.uuid4())
        now_box = [self._now_ms()]

        def _try_select(conn: sqlite3.Connection) -> str | None:
            conn.executemany(
                """
                INSERT OR IGNORE INTO nvidia_account_budget
                    (id, next_request_at, cooldown_until, forbidden_until,
                     disabled, last_selected_at, lease_until)
                VALUES (?, 0, 0, 0, 0, 0, 0)
                """,
                [(cid,) for cid in ids],
            )
            # 쓰기 잠금을 얻기까지 기다린 시간은 예약 유효 기간에서 제외한다.
            now = self._now_ms()
            now_box[0] = now
            conn.execute(
                "DELETE FROM nvidia_account_request WHERE started_at <= ?",
                (now - self.window_ms,),
            )
            row = conn.execute(
                f"""
                UPDATE nvidia_account_budget
                SET lease_owner = ?, lease_until = ?, last_selected_at = ?
                WHERE id = (
                    SELECT b.id FROM nvidia_account_budget b
                    WHERE b.id IN ({placeholders})
                      AND b.disabled = 0
                      AND b.next_request_at <= ?
                      AND b.cooldown_until <= ?
                      AND b.lease_until <= ?
                      AND (
                          SELECT COUNT(*) FROM nvidia_account_request r
                          WHERE r.account_id = b.id AND r.started_at > ?
                      ) < ?
                    ORDER BY b.last_selected_at, b.id
                    LIMIT 1
                )
                RETURNING id
                """,
                (
                    owner,
                    now + self.lease_ms,
                    now,
                    *ids,
                    now,
                    now,
                    now,
                    now - self.window_ms,
                    self.requests_per_minute,
                ),
            ).fetchone()
            if row is None:
                return None
            selected_id = str(row["id"])
            conn.execute(
                """
                INSERT INTO nvidia_account_request (id, account_id, started_at)
                VALUES (?, ?, ?)
                """,
                (owner, selected_id, now),
            )
            return selected_id

        selected = self._store.transaction(_try_select)
        now = now_box[0]

        if selected is None:
            self._raise_unavailable(ids, placeholders, now)
            raise AssertionError("unreachable")

        cred = self._keys[selected]
        return NvidiaReservation(
            name=cred.name,
            api_key=cred.api_key,
            owner=owner,
            renew_fn=lambda: self._renew_lease(selected, owner),
            clear_fn=lambda: self._clear_lease(selected, owner),
            heartbeat_ms=self.heartbeat_ms,
            enable_heartbeat=self._enable_heartbeat,
            thread_name=f"nvidia-lease-{owner[:8]}",
        )

    def wait_and_reserve(
        self,
        *,
        max_wait_s: float = 120.0,
        sleep: Callable[[float], None] = time.sleep,
    ) -> NvidiaReservation:
        """사용 가능한 키가 나올 때까지 최대 `max_wait_s`초 기다렸다가 예약한다.

        상한은 sleep의 합이 아니라 실제로 흐른 시간(SQLite busy 재시도 포함)으로 잰다.
        """
        started = self._monotonic()
        while True:
            try:
                return self.reserve()
            except NvidiaPoolBusyError as exc:
                wait_s = exc.retry_after_ms / 1000.0
                if self._monotonic() - started + wait_s > max_wait_s:
                    raise NvidiaPoolBusyError(
                        f"NVIDIA 키 대기 한도({max_wait_s:.0f}초) 초과: {exc}",
                        retry_after_ms=exc.retry_after_ms,
                    ) from exc
                sleep(wait_s)

    def run_with_key(
        self,
        work: Callable[[NvidiaReservation], object],
        *,
        max_wait_s: float = 120.0,
        sleep: Callable[[float], None] = time.sleep,
    ):
        """키를 예약해 `work`를 실행한다.

        `work`가 `KeyRejected`를 던지면 `_KEY_POLICIES`대로 그 키를 기록하고 다른 키로 다시
        보낸다. 더 보내지 않기로 하면 `KeyPoolGaveUp` 하나로 알린다.
        """
        tries = {status: 0 for status in _KEY_POLICIES}
        # 키 거절 횟수 상한: 인증·권한은 키마다 한 번, 한도(429)는 재시도 수 + 다른 키 수
        limits = {
            status: len(self._keys)
            if policy.key_problem
            else (self.rate_limit_retries + len(self._keys) - 1)
            for status, policy in _KEY_POLICIES.items()
        }
        while True:
            try:
                reservation = self.wait_and_reserve(max_wait_s=max_wait_s, sleep=sleep)
            except (NvidiaAllKeysAuthError, NvidiaAllKeysForbiddenError) as exc:
                raise KeyPoolGaveUp(str(exc), key_problem=True) from exc
            except NvidiaPoolBusyError as exc:
                raise KeyPoolGaveUp(str(exc), key_problem=False) from exc
            try:
                return work(reservation)
            except KeyRejected as exc:
                if exc.status not in _KEY_POLICIES:
                    raise
                self.record_failure(reservation, exc.status, exc.retry_after)
                if tries[exc.status] >= limits[exc.status]:
                    key_problem = _KEY_POLICIES[exc.status].key_problem
                    raise KeyPoolGaveUp(str(exc), key_problem=key_problem) from exc
                tries[exc.status] += 1
            finally:
                reservation.release()

    def _raise_unavailable(self, ids: list[str], placeholders: str, now: int) -> None:
        def _inspect(conn: sqlite3.Connection):
            rows = conn.execute(
                f"""
                SELECT id, cooldown_until, forbidden_until, next_request_at, lease_until
                FROM nvidia_account_budget
                WHERE id IN ({placeholders}) AND disabled = 0
                """,
                ids,
            ).fetchall()
            if not rows:
                return "auth", 0
            if all(int(row["forbidden_until"]) > now for row in rows):
                retry_ms = min(int(row["forbidden_until"]) for row in rows) - now
                return "forbidden", retry_ms
            waits: list[int] = []
            for row in rows:
                cid = str(row["id"])
                count_row = conn.execute(
                    """
                    SELECT COUNT(*) AS cnt, MIN(started_at) AS oldest
                    FROM nvidia_account_request
                    WHERE account_id = ? AND started_at > ?
                    """,
                    (cid, now - self.window_ms),
                ).fetchone()
                cnt = int(count_row["cnt"])
                oldest = count_row["oldest"]
                quota = (
                    int(oldest) + self.window_ms
                    if cnt >= self.requests_per_minute and oldest is not None
                    else now
                )
                lease = now + 500 if int(row["lease_until"]) > now else now
                ready_at = max(
                    int(row["cooldown_until"]),
                    int(row["next_request_at"]),
                    quota,
                    lease,
                )
                waits.append(ready_at - now)
            return "busy", max(1, min(waits))

        kind, retry_ms = self._store.query(_inspect)
        if kind == "auth":
            raise NvidiaAllKeysAuthError("모든 NVIDIA API 키가 인증 오류(401)로 비활성화되었다")
        if kind == "forbidden":
            raise NvidiaAllKeysForbiddenError(
                "남은 모든 NVIDIA API 키가 모델 권한 오류(403)로 쿨다운 중이다",
                retry_after_ms=retry_ms,
            )
        raise NvidiaPoolBusyError("NVIDIA 키 예산·잠금 대기 중", retry_after_ms=retry_ms)

    def _renew_lease(self, selected: str, owner: str) -> bool:
        def _update(conn: sqlite3.Connection) -> bool:
            now = self._now_ms()
            cursor = conn.execute(
                """
                UPDATE nvidia_account_budget
                SET lease_until = ?
                WHERE id = ? AND lease_owner = ? AND lease_until > ?
                """,
                (now + self.lease_ms, selected, owner, now),
            )
            return cursor.rowcount > 0

        return bool(self._store.transaction(_update))

    def _clear_lease(self, selected: str, owner: str) -> None:
        def _update(conn: sqlite3.Connection) -> None:
            conn.execute(
                """
                UPDATE nvidia_account_budget
                SET lease_owner = NULL, lease_until = 0
                WHERE id = ? AND lease_owner = ?
                """,
                (selected, owner),
            )

        self._store.transaction(_update)

    def record_failure(
        self,
        reservation: NvidiaReservation,
        status: int,
        retry_after: str | None = None,
    ) -> None:
        """거절된 키를 `_KEY_POLICIES`대로 기록한다(끄기, 권한 쿨다운, Retry-After 쿨다운).

        키의 상태라 lease를 잃은 뒤에도 기록한다(lease 해제만 소유자를 확인한다).
        """
        policy = _KEY_POLICIES[status]
        now = self._now_ms()
        until = now
        if policy.forbid:
            until = now + self.forbidden_cooldown_ms
        elif policy.cooldown_from_retry_after:
            until = now + max(1, parse_retry_after_ms(retry_after, now_ms=now))

        def _update(conn: sqlite3.Connection) -> None:
            conn.execute(
                """
                UPDATE nvidia_account_budget
                SET disabled = MAX(disabled, ?),
                    cooldown_until = MAX(cooldown_until, ?),
                    forbidden_until = MAX(forbidden_until, ?)
                WHERE id = ?
                """,
                (
                    int(policy.disable),
                    until,
                    until if policy.forbid else 0,
                    credential_id(reservation.api_key),
                ),
            )

        self._store.transaction(_update)


class AiCallPermit(Lease):
    """획득한 FIFO 동시성 슬롯의 lease."""

    def __init__(self, *, lease_id: str, wait_ms: int, **lease) -> None:
        super().__init__(**lease)
        self.lease_id = lease_id
        self.wait_ms = wait_ms

    def __repr__(self) -> str:
        return f"AiCallPermit(lease_id={self.lease_id!r})"


class AiCallScheduler:
    """SQLite 기반 프로세스 간 FIFO AI 호출 동시성 스케줄러.

    실제 AI 호출 동안에는 DB 트랜잭션을 잡지 않고, lease와 heartbeat로 슬롯을 유지한다.
    """

    def __init__(
        self,
        db_path: Path | str,
        *,
        limit: int = DEFAULT_CONCURRENCY,
        max_concurrency: int = MAX_CONCURRENCY,
        lease_ms: int = DEFAULT_LEASE_MS,
        heartbeat_ms: int = DEFAULT_HEARTBEAT_MS,
        poll_interval_s: float = 0.025,
        now_ms: Callable[[], int] = _default_now_ms,
        monotonic: Callable[[], float] = time.monotonic,  # 대기 상한을 재는 시계(초)
        sleep: Callable[[float], None] = time.sleep,
        enable_heartbeat: bool = True,
    ) -> None:
        if (
            not isinstance(limit, int)
            or isinstance(limit, bool)
            or limit < 1
            or limit > max_concurrency
        ):
            raise ValueError(f"AI 호출 동시성 상한은 1..{max_concurrency} 정수여야 한다")
        self._store = _SqliteStore(db_path)
        self.limit = limit
        self.lease_ms = lease_ms
        self.heartbeat_ms = heartbeat_ms
        self.poll_interval_s = poll_interval_s
        self._now_ms = now_ms
        self._monotonic = monotonic
        self._sleep = sleep
        self._enable_heartbeat = enable_heartbeat

    def close(self) -> None:
        self._store.close()

    def acquire(self, max_wait_s: float | None = None) -> AiCallPermit:
        """FIFO 차례가 오면 슬롯을 받는다. `max_wait_s`(실제로 흐른 시간)를 넘기면 포기한다."""
        lease_id = str(uuid.uuid4())
        started = self._now_ms()
        waiting_since = self._monotonic()
        self._enqueue(lease_id)
        try:
            while True:
                if self._try_acquire(lease_id):
                    break
                if max_wait_s is not None and self._monotonic() - waiting_since >= max_wait_s:
                    raise SlotWaitTimeout(f"AI 호출 슬롯 대기 한도({max_wait_s:.0f}초) 초과")
                self._sleep(self.poll_interval_s)

            return AiCallPermit(
                lease_id=lease_id,
                wait_ms=max(0, self._now_ms() - started),
                renew_fn=lambda: self._renew(lease_id),
                clear_fn=lambda: self._remove(lease_id),
                heartbeat_ms=self.heartbeat_ms,
                enable_heartbeat=self._enable_heartbeat,
                thread_name=f"ai-slot-{lease_id[:8]}",
            )
        except BaseException:
            self._remove(lease_id)
            raise

    def _enqueue(self, lease_id: str) -> None:
        def _insert(conn: sqlite3.Connection) -> None:
            conn.execute(
                """
                INSERT OR IGNORE INTO ai_call_lease
                    (id, state, concurrency_limit, lease_until)
                VALUES (?, 'waiting', ?, ?)
                """,
                (lease_id, self.limit, self._now_ms() + self.lease_ms),
            )

        self._store.transaction(_insert)

    def _try_acquire(self, lease_id: str) -> bool:
        def _claim(conn: sqlite3.Connection) -> bool:
            now = self._now_ms()
            conn.execute("DELETE FROM ai_call_lease WHERE lease_until <= ?", (now,))
            conn.execute(
                "UPDATE ai_call_lease SET lease_until = ? WHERE id = ?",
                (now + self.lease_ms, lease_id),
            )
            cursor = conn.execute(
                """
                UPDATE ai_call_lease
                SET state = 'running'
                WHERE id = ?
                  AND state = 'waiting'
                  AND lease_until > ?
                  AND rowid = (
                      SELECT MIN(rowid) FROM ai_call_lease
                      WHERE state = 'waiting' AND lease_until > ?
                  )
                  AND (
                      SELECT COUNT(*) FROM ai_call_lease
                      WHERE state = 'running' AND lease_until > ?
                  ) < MIN(
                      ?,
                      (SELECT MIN(concurrency_limit) FROM ai_call_lease WHERE lease_until > ?)
                  )
                """,
                (lease_id, now, now, now, self.limit, now),
            )
            if cursor.rowcount == 1:
                return True
            row = conn.execute(
                "SELECT state, lease_until FROM ai_call_lease WHERE id = ?",
                (lease_id,),
            ).fetchone()
            return bool(row and row["state"] == "running" and int(row["lease_until"]) > now)

        return bool(self._store.transaction(_claim))

    def _renew(self, lease_id: str) -> bool:
        def _update(conn: sqlite3.Connection) -> bool:
            now = self._now_ms()
            cursor = conn.execute(
                """
                UPDATE ai_call_lease
                SET lease_until = ?
                WHERE id = ? AND state = 'running' AND lease_until > ?
                """,
                (now + self.lease_ms, lease_id, now),
            )
            return cursor.rowcount > 0

        return bool(self._store.transaction(_update))

    def _remove(self, lease_id: str) -> None:
        def _delete(conn: sqlite3.Connection) -> None:
            conn.execute("DELETE FROM ai_call_lease WHERE id = ?", (lease_id,))

        self._store.transaction(_delete)
