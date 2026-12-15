"""NVIDIA 멀티키 풀(NvidiaKeyPool)과 키 거절 정책."""

from __future__ import annotations

import hashlib
import re
import sqlite3
import time
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from llm.sqlite_lease import (
    DEFAULT_HEARTBEAT_MS,
    DEFAULT_LEASE_MS,
    DEFAULT_REQUESTS_PER_MINUTE,
    DEFAULT_WINDOW_MS,
    FORBIDDEN_COOLDOWN_MS,
    MAX_REQUESTS_PER_MINUTE,
    Lease,
    SchedulerError,
    _default_now_ms,
    _SqliteStore,
    parse_retry_after_ms,
)

_NUMBERED_KEY_RE = re.compile(r"^NVIDIA_API_KEY_([1-9][0-9]*)$")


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
                    (id, cooldown_until, forbidden_until,
                     disabled, last_selected_at, lease_until)
                VALUES (?, 0, 0, 0, 0, 0)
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
                SELECT id, cooldown_until, forbidden_until, lease_until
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
