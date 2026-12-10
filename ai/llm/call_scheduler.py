"""SQLite 기반 프로세스 간 FIFO AI 호출 동시성 스케줄러."""

from __future__ import annotations

import sqlite3
import time
import uuid
from collections.abc import Callable
from pathlib import Path

from llm.sqlite_lease import (
    DEFAULT_CONCURRENCY,
    DEFAULT_HEARTBEAT_MS,
    DEFAULT_LEASE_MS,
    MAX_CONCURRENCY,
    Lease,
    SchedulerError,
    _default_now_ms,
    _SqliteStore,
)


class SlotWaitTimeout(SchedulerError):
    """AI 호출 슬롯을 대기 상한 안에 받지 못했다."""


class AiCallPermit(Lease):
    """획득한 FIFO 동시성 슬롯의 lease."""

    def __init__(self, *, lease_id: str, **lease) -> None:
        super().__init__(**lease)
        self.lease_id = lease_id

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
