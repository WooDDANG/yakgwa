"""NVIDIA 멀티키 풀(NvidiaKeyPool), FIFO 스케줄러(AiCallScheduler), LlmClient 통합 테스트.

네트워크 없음, 가짜 키, 임시 SQLite DB.
"""

from __future__ import annotations

import itertools
import threading
import time
from email.utils import formatdate

import httpx
import pytest

from llm.client import (
    ERNIE,
    NEMOTRON_NVIDIA,
    Budget,
    LlmClient,
    LlmError,
    LlmSettings,
    ResponseCache,
    build_llm_client,
)
from llm.nvidia_scheduler import (
    AiCallScheduler,
    KeyPoolGaveUp,
    KeyRejected,
    Lease,
    LeaseLostError,
    NvidiaAllKeysAuthError,
    NvidiaAllKeysForbiddenError,
    NvidiaCredential,
    NvidiaKeyPool,
    NvidiaPoolBusyError,
    SlotWaitTimeout,
    load_nvidia_credentials,
    parse_retry_after_ms,
    scheduler_db_path,
)

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["ok"],
    "properties": {"ok": {"type": "boolean"}},
}
MESSAGES = [{"role": "user", "content": "공개 규정 글"}]


class FakeClock:
    def __init__(self, start_ms: int = 1_700_000_000_000) -> None:
        self.now = start_ms

    def __call__(self) -> int:
        return self.now

    def advance(self, ms: int) -> None:
        self.now += ms


def nvidia_ok(content: str = '{"ok": true}') -> httpx.Response:
    body = {
        "model": NEMOTRON_NVIDIA.id,
        "choices": [{"message": {"content": content}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 100, "completion_tokens": 10},
    }
    return httpx.Response(200, json=body)


def ernie_ok(content: str = '{"ok": true}') -> httpx.Response:
    body = {
        "model": ERNIE.id,
        "provider": "Baidu",
        "choices": [{"message": {"content": content}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 80, "completion_tokens": 8},
    }
    return httpx.Response(200, json=body)


# --- 자격 증명 및 설정 ---


def test_load_nvidia_credentials_prefers_numbered_keys_and_deduplicates(tmp_path):
    creds = load_nvidia_credentials(
        env={
            "NVIDIA_API_KEY": "testkey-nvapi-single",
            "NVIDIA_API_KEY_2": "testkey-nvapi-two",
            "NVIDIA_API_KEY_1": "testkey-nvapi-one",
            "NVIDIA_API_KEY_3": "testkey-nvapi-one",  # 중복 제거
            "NVIDIA_API_KEY_10": "testkey-nvapi-ten",
        }
    )
    assert [(c.name, c.api_key) for c in creds] == [
        ("NVIDIA_API_KEY_1", "testkey-nvapi-one"),
        ("NVIDIA_API_KEY_2", "testkey-nvapi-two"),
        ("NVIDIA_API_KEY_10", "testkey-nvapi-ten"),
    ]
    assert "testkey-nvapi-one" not in repr(creds[0])


def test_settings_read_keys_and_limits_from_the_repo_env_file(tmp_path, monkeypatch):
    for name in (
        "NVIDIA_API_KEY",
        "NVIDIA_API_KEY_1",
        "NVIDIA_API_KEY_2",
        "OPENROUTER_API_KEY",
        "NVIDIA_REQUESTS_PER_MINUTE",
        "AI_CALL_CONCURRENCY",
    ):
        monkeypatch.delenv(name, raising=False)
    (tmp_path / ".env").write_text(
        "NVIDIA_API_KEY=testkey-nvapi-from-file\nOPENROUTER_API_KEY=testkey-sk-or-file\n"
        "NVIDIA_REQUESTS_PER_MINUTE=25\nAI_CALL_CONCURRENCY=3\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("AI_CALL_CONCURRENCY", "4")  # 환경 변수가 .env를 이긴다

    settings = LlmSettings.from_repo(tmp_path)
    assert [(c.name, c.api_key) for c in settings.nvidia_keys] == [
        ("NVIDIA_API_KEY", "testkey-nvapi-from-file")
    ]
    assert settings.keys == {
        "nvidia": "testkey-nvapi-from-file",
        "openrouter": "testkey-sk-or-file",
    }
    assert (settings.nvidia_requests_per_minute, settings.concurrency) == (25, 4)
    # 설정을 출력해도 키가 드러나지 않는다
    assert "testkey-nvapi-from-file" not in repr(settings)
    assert "testkey-sk-or-file" not in repr(settings)

    defaults = LlmSettings.from_env({})
    assert (defaults.nvidia_requests_per_minute, defaults.concurrency) == (40, 1)
    assert defaults.keys == {}


def test_concurrency_defaults_to_key_count_minus_one():
    """설정이 없으면 키 하나를 비상용으로 남기고 나머지 수만큼 동시에 부른다."""
    four = {f"NVIDIA_API_KEY_{i}": f"testkey-nvapi-{i}" for i in range(1, 5)}
    assert LlmSettings.from_env(four).concurrency == 3
    assert LlmSettings.from_env({"NVIDIA_API_KEY": "testkey-nvapi-only"}).concurrency == 1
    # 값이 같은 키는 하나로 센다
    assert LlmSettings.from_env({"NVIDIA_API_KEY_1": "a", "NVIDIA_API_KEY_2": "a"}).concurrency == 1
    many = {f"NVIDIA_API_KEY_{i}": f"testkey-nvapi-{i}" for i in range(1, 31)}
    assert LlmSettings.from_env(many).concurrency == 16
    # 직접 정한 값이 이긴다
    assert LlmSettings.from_env({**four, "AI_CALL_CONCURRENCY": "4"}).concurrency == 4


@pytest.mark.parametrize(
    ("env", "fields", "words"),
    [
        ({"NVIDIA_REQUESTS_PER_MINUTE": "0"}, {}, "분당 요청 수"),
        ({"NVIDIA_REQUESTS_PER_MINUTE": "abc"}, {}, "정수"),
        ({"AI_CALL_CONCURRENCY": "0"}, {}, "동시성 슬롯 수"),
        ({"AI_CALL_CONCURRENCY": "99"}, {}, "동시성 슬롯 수"),
        ({}, {"key_wait_s": 0}, "키 대기 상한"),
        ({}, {"slot_wait_s": -1}, "슬롯 대기 상한"),
        ({}, {"retries": -1}, "재시도 수"),
        ({}, {"daily_limits": {"nvidia": -1}}, "하루 한도"),
    ],
)
def test_settings_reject_invalid_limits_before_assembly(env, fields, words):
    with pytest.raises(ValueError, match=words):
        LlmSettings.from_env(env, **fields)


def test_parse_retry_after_ms():
    assert parse_retry_after_ms(None) == 60_000
    assert parse_retry_after_ms("12") == 12_000
    assert parse_retry_after_ms("1.5") == 1_500
    now_s = 1_700_000_000
    future_http_date = formatdate(now_s + 30, usegmt=True)
    assert parse_retry_after_ms(future_http_date, now_ms=now_s * 1000) == 30_000


# --- NvidiaKeyPool ---


def test_key_pool_round_robin_and_exclusive_lease_across_instances(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-secret-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-secret-2"),
    ]
    pool_a = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)
    pool_b = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)

    # 두 인스턴스가 동시에 예약하면 서로 다른 키를 받는다
    r1 = pool_a.reserve()
    r2 = pool_b.reserve()
    assert {r1.name, r2.name} == {"NVIDIA_API_KEY_1", "NVIDIA_API_KEY_2"}

    # 모든 키가 lease 중이면 busy 예외(lease 대기 500ms)
    with pytest.raises(NvidiaPoolBusyError) as exc_info:
        pool_a.reserve()
    assert exc_info.value.retry_after_ms == 500

    # r1 반납 후 r1이 다시 선택된다
    r1.release()
    clock.advance(100)
    r3 = pool_b.reserve()
    assert r3.name == r1.name
    r2.release()
    r3.release()

    # DB 파일에 원본 API 키가 절대 평문으로 저장되지 않는다
    raw_bytes = db.read_bytes()
    assert b"testkey-nvapi-secret-1" not in raw_bytes
    assert b"testkey-nvapi-secret-2" not in raw_bytes


def test_key_pool_rpm_sliding_window_and_recovery(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    pool = NvidiaKeyPool(
        db,
        [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")],
        requests_per_minute=2,
        now_ms=clock,
        enable_heartbeat=False,
    )

    with pool.reserve():
        pass
    clock.advance(10_000)
    with pool.reserve():
        pass

    # 60초 윈도우 내 2회 소진 → 첫 요청 시각 + 60초까지 50초 대기
    with pytest.raises(NvidiaPoolBusyError) as exc_info:
        pool.reserve()
    assert exc_info.value.retry_after_ms == 50_000

    # 50초 경과하면 첫 요청이 윈도우에서 빠져나가 다시 예약 가능
    clock.advance(50_000)
    with pool.reserve() as r:
        assert r.name == "NVIDIA_API_KEY_1"


def test_key_pool_failure_modes_401_403_429(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-2"),
    ]
    pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)

    # 첫 키 429(15초 쿨다운) → 두 번째 키 즉시 선택
    r1 = pool.reserve()
    pool.record_failure(r1, 429, retry_after="15")
    r1.release()

    r2 = pool.reserve()
    assert r2.name != r1.name
    # 두 번째 키 401 영구 비활성화
    pool.record_failure(r2, 401)
    r2.release()

    # 이제 첫 키는 15초 쿨다운 중, 두 번째 키는 비활성화 → 15초 대기
    with pytest.raises(NvidiaPoolBusyError) as busy:
        pool.reserve()
    assert busy.value.retry_after_ms == 15_000

    # 15초 후 첫 키가 돌아오고, 403 받으면 남은 키가 모두 403이라 즉시 NvidiaAllKeysForbiddenError
    clock.advance(15_000)
    r3 = pool.reserve()
    assert r3.name == r1.name
    pool.record_failure(r3, 403)
    r3.release()

    with pytest.raises(NvidiaAllKeysForbiddenError) as forbidden:
        pool.reserve()
    assert forbidden.value.retry_after_ms == 60 * 60 * 1000

    # 1시간 후 첫 키 복구 → 401 받으면 모든 키 인증 실패
    clock.advance(60 * 60 * 1000)
    r4 = pool.reserve()
    pool.record_failure(r4, 401)
    r4.release()

    with pytest.raises(NvidiaAllKeysAuthError):
        pool.reserve()


def test_key_pool_reclaims_expired_lease(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    pool = NvidiaKeyPool(
        db,
        [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")],
        lease_ms=5_000,
        now_ms=clock,
        enable_heartbeat=False,
    )

    _leaked = pool.reserve()  # release 하지 않고 만료 시뮬레이션
    clock.advance(5_000)
    with pool.reserve() as reclaimed:
        assert reclaimed.name == "NVIDIA_API_KEY_1"


# --- AiCallScheduler ---


def test_ai_call_scheduler_fifo_order_and_concurrency_limit(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    scheduler = AiCallScheduler(db, limit=1, poll_interval_s=0.01, enable_heartbeat=False)

    order: list[str] = []
    first_entered = threading.Event()
    release_first = threading.Event()

    def worker(label: str, hold: bool = False) -> None:
        with scheduler.acquire():
            order.append(label)
            if hold:
                first_entered.set()
                release_first.wait(timeout=2.0)

    t1 = threading.Thread(target=worker, args=("first", True))
    t1.start()
    assert first_entered.wait(timeout=2.0)

    t2 = threading.Thread(target=worker, args=("second",))
    t2.start()
    time.sleep(0.05)  # second가 먼저 큐에 들어가도록 대기

    t3 = threading.Thread(target=worker, args=("third",))
    t3.start()
    time.sleep(0.05)

    release_first.set()
    for t in (t1, t2, t3):
        t.join(timeout=3.0)

    assert order == ["first", "second", "third"]


def test_ai_call_scheduler_leaves_the_queue_when_a_waiter_gives_up(tmp_path):
    db = tmp_path / "scheduler.sqlite3"

    class GiveUp(Exception):
        pass

    def give_up(_seconds: float) -> None:
        raise GiveUp  # 기다리던 프로세스가 중단됐다(예: Ctrl-C)

    holder = AiCallScheduler(db, limit=1, enable_heartbeat=False)
    waiter = AiCallScheduler(db, limit=1, sleep=give_up, enable_heartbeat=False)
    with holder.acquire():
        with pytest.raises(GiveUp):
            waiter.acquire()

    # 포기한 대기자는 대기열에서 빠져, 다음 호출이 앞에 막히지 않고 기다림 없이 슬롯을 받는다
    impatient = AiCallScheduler(db, limit=1, sleep=give_up, enable_heartbeat=False)
    with impatient.acquire() as permit:
        assert permit.lease_id


# --- LlmClient 통합 ---


def _make_pooled_client(tmp_path, responses, creds, clock, *, rpm=40, limit=1):
    seen: list[httpx.Request] = []
    sleeps: list[float] = []
    replies = iter(responses)

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return next(replies)

    def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock.advance(int(seconds * 1000))

    db = tmp_path / "scheduler.sqlite3"
    pool = NvidiaKeyPool(
        db,
        creds,
        requests_per_minute=rpm,
        now_ms=clock,
        enable_heartbeat=False,
    )
    scheduler = AiCallScheduler(db, limit=limit, now_ms=clock, enable_heartbeat=False)
    day = "2026-12-06"
    client = LlmClient(
        {"openrouter": "testkey-sk-or-test"},
        httpx.Client(transport=httpx.MockTransport(handler)),
        {
            "nvidia": Budget(tmp_path / "usage-nvidia.json", 50, day, "NVIDIA"),
            "openrouter": Budget(tmp_path / "usage.json", 50, day, "OpenRouter"),
        },
        ResponseCache(tmp_path / "cache"),
        models=(NEMOTRON_NVIDIA, ERNIE),
        sleep=fake_sleep,
        clock=lambda: clock() / 1000.0,
        nvidia_pool=pool,
        scheduler=scheduler,
    )
    return client, seen, sleeps


def test_llm_client_rotates_on_401_and_429_without_falling_back_to_ernie(tmp_path):
    clock = FakeClock()
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-key-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-key-2"),
        NvidiaCredential("NVIDIA_API_KEY_3", "testkey-nvapi-key-3"),
    ]
    responses = [
        httpx.Response(401, json={"detail": "bad key testkey-nvapi-key-1"}),
        httpx.Response(429, json={"detail": "rate limit"}, headers={"Retry-After": "30"}),
        nvidia_ok(),
    ]
    client, seen, sleeps = _make_pooled_client(tmp_path, responses, creds, clock)
    answer = client.complete_json(MESSAGES, "check", SCHEMA)

    assert answer.model == NEMOTRON_NVIDIA.id
    assert answer.data == {"ok": True}
    # 키 3개를 순서대로 써서 별도 대기(sleep) 없이 성공했다
    auths = [req.headers["Authorization"] for req in seen]
    assert len(set(auths)) == 3
    assert sleeps == []


def test_llm_client_falls_back_to_ernie_when_all_nvidia_keys_fail_auth(tmp_path):
    clock = FakeClock()
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-bad-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-bad-2"),
    ]
    responses = [
        httpx.Response(401, json={"detail": "invalid testkey-nvapi-bad-1"}),
        httpx.Response(401, json={"detail": "invalid testkey-nvapi-bad-2"}),
        ernie_ok(),
    ]
    client, seen, _ = _make_pooled_client(tmp_path, responses, creds, clock)
    answer = client.complete_json(MESSAGES, "check", SCHEMA)

    assert answer.model == ERNIE.id
    assert "nvidia" in client.blocked
    # 오류 메시지에 키가 노출되지 않는다
    for failure in client.usage.failures:
        assert "testkey-nvapi-bad-1" not in failure
        assert "testkey-nvapi-bad-2" not in failure


def test_llm_client_waits_for_cooldown_when_all_nvidia_keys_hit_429(tmp_path):
    clock = FakeClock()
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-2"),
    ]
    responses = [
        httpx.Response(429, json={"detail": "busy"}, headers={"Retry-After": "10"}),
        httpx.Response(429, json={"detail": "busy"}, headers={"Retry-After": "4"}),
        nvidia_ok(),
    ]
    client, seen, sleeps = _make_pooled_client(tmp_path, responses, creds, clock)
    answer = client.complete_json(MESSAGES, "check", SCHEMA)

    assert answer.model == NEMOTRON_NVIDIA.id
    # 두 키 중 더 짧은 쿨다운(4초)만 기다린 뒤 재시도해 성공
    assert sleeps == [4.0]
    assert len(seen) == 3


def test_key_pool_run_with_key_rotates_and_enforces_max_wait(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    sleeps: list[float] = []

    def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock.advance(int(seconds * 1000))

    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-2"),
    ]
    pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)

    attempts: list[str] = []

    def work(res):
        attempts.append(res.name)
        if len(attempts) == 1:
            raise KeyRejected(429, "rate limited", retry_after="5")
        return res.name

    winner = pool.run_with_key(work, max_wait_s=10.0, sleep=fake_sleep)
    assert len(attempts) == 2 and attempts[0] != attempts[1]
    assert winner == attempts[1]
    assert sleeps == []

    # 두 키 모두 긴 쿨다운이면 대기 상한을 넘겨 포기한다(키 문제는 아니다)
    def always_429(_res):
        raise KeyRejected(429, "busy", retry_after="60")

    with pytest.raises(KeyPoolGaveUp) as gave_up:
        pool.run_with_key(always_429, max_wait_s=10.0, sleep=fake_sleep)
    assert gave_up.value.key_problem is False


@pytest.mark.parametrize(
    ("statuses", "key_problem"),
    [
        ((401, 401), True),  # 모든 키가 무효: 이번 실행에서 NVIDIA를 다시 부르지 않는다
        ((403, 403), True),  # 모든 키가 모델 권한 없음
        ((429, 429, 429, 429, 429, 429), False),  # 한도에 걸렸을 뿐: 다른 모델은 부를 수 있다
    ],
)
def test_key_pool_gives_up_with_one_verdict_per_kind_of_failure(tmp_path, statuses, key_problem):
    """#121: 일하는 쪽은 상태 코드만 보고하고, 키 풀은 포기할 때 키 문제인지만 알려 준다."""
    clock = FakeClock()

    def fake_sleep(seconds: float) -> None:
        clock.advance(int(seconds * 1000))

    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-2"),
    ]
    pool = NvidiaKeyPool(tmp_path / "s.sqlite3", creds, now_ms=clock, enable_heartbeat=False)
    replies = iter(statuses)
    tried: list[str] = []

    def work(res):
        tried.append(res.name)
        raise KeyRejected(next(replies), "거절", retry_after="1")

    with pytest.raises(KeyPoolGaveUp) as gave_up:
        pool.run_with_key(work, max_wait_s=600.0, sleep=fake_sleep)
    assert gave_up.value.key_problem is key_problem
    assert set(tried) == {"NVIDIA_API_KEY_1", "NVIDIA_API_KEY_2"}  # 두 키를 모두 써 봤다
    assert len(tried) <= len(statuses)


def test_heartbeat_sets_lease_lost_when_lease_is_stolen(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    pool = NvidiaKeyPool(
        db,
        [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")],
        lease_ms=100,
        heartbeat_ms=20,
        now_ms=clock,
        enable_heartbeat=True,
    )
    with pool.reserve() as res:
        # 시계를 lease 만료 시점 이후로 점프시키면 heartbeat 갱신이 실패하고 lease_lost가 켜진다
        clock.advance(200)
        assert res.lease_lost.wait(timeout=1.0)

    scheduler = AiCallScheduler(
        db,
        limit=1,
        lease_ms=100,
        heartbeat_ms=20,
        now_ms=clock,
        enable_heartbeat=True,
    )
    with scheduler.acquire() as permit:
        clock.advance(200)
        assert permit.lease_lost.wait(timeout=1.0)


def test_key_reservation_and_call_slot_report_a_lost_lease_the_same_way(tmp_path):
    """#115: 키 예약과 동시성 슬롯은 같은 lease 손잡이로 상실을 알리고 해제를 여러 번 받는다."""
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    pool = NvidiaKeyPool(
        db,
        [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")],
        lease_ms=100,
        heartbeat_ms=20,
        now_ms=clock,
        enable_heartbeat=True,
    )
    scheduler = AiCallScheduler(
        db, limit=1, lease_ms=100, heartbeat_ms=20, now_ms=clock, enable_heartbeat=True
    )
    for take in (pool.reserve, scheduler.acquire):
        lease = take()
        assert isinstance(lease, Lease)
        lease.raise_if_lost()  # 살아 있으면 아무 일도 없다
        clock.advance(200)
        assert lease.lease_lost.wait(timeout=1.0)
        with pytest.raises(LeaseLostError):
            lease.raise_if_lost()
        lease.release()
        lease.release()  # 두 번째 해제도 오류 없이 지나간다


# --- #97: LLM 런타임 단일 조립 및 .env 파싱 ---


def test_build_llm_client_assembles_only_from_settings(tmp_path):
    state_dir = tmp_path / "state"
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return nvidia_ok()

    keys = {"NVIDIA_API_KEY_1": "testkey-nvapi-a", "NVIDIA_API_KEY_2": "testkey-nvapi-b"}
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        disabled, why = build_llm_client(LlmSettings(enabled=False), state_dir, http)
        assert disabled is None and "건너뜀" in why

        empty, empty_why = build_llm_client(LlmSettings(models=()), state_dir, http)
        assert empty is None and "모델" in empty_why

        no_key, no_key_why = build_llm_client(LlmSettings(api="nvidia"), state_dir, http)
        assert no_key is None and "NVIDIA_API_KEY" in no_key_why

        client, reason = build_llm_client(LlmSettings.from_env(keys), state_dir, http)
        assert reason == ""
        with client:
            _ask(client, "공개 규정 글")
    assert [r.headers["Authorization"] for r in seen] == ["Bearer testkey-nvapi-a"]


# --- #117: 설정 객체 하나로 LLM 런타임 한도를 정한다 ---


def _ask(client: LlmClient, text: str) -> None:
    client.complete_json([{"role": "user", "content": text}], "check", SCHEMA)


def test_requests_per_minute_from_settings_paces_nvidia_requests(tmp_path):
    clock = FakeClock()
    sleeps: list[float] = []

    def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock.advance(int(seconds * 1000))

    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return nvidia_ok()

    settings = LlmSettings.from_env(
        {"NVIDIA_API_KEY": "testkey-nvapi-1", "NVIDIA_REQUESTS_PER_MINUTE": "1"}, api="nvidia"
    )
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        client, why = build_llm_client(
            settings, tmp_path / "state", http, now_ms=clock, sleep=fake_sleep
        )
        assert why == ""
        with client:
            _ask(client, "첫 번째 글")
            _ask(client, "두 번째 글")

    assert len(seen) == 2
    # 분당 1회: 두 번째 요청은 첫 요청 뒤 60초를 기다렸다가 나간다
    assert sum(sleeps) == pytest.approx(60.0, abs=0.5)


@pytest.mark.parametrize(("fifo", "waits"), [(False, False), (True, True)])
def test_openrouter_fifo_setting_decides_whether_openrouter_calls_wait_for_a_slot(
    tmp_path, fifo, waits
):
    state_dir = tmp_path / "state"
    settings = LlmSettings.from_env(
        {"OPENROUTER_API_KEY": "testkey-sk-or-test"}, api="openrouter", openrouter_fifo=fifo
    )
    # 다른 프로세스가 하나뿐인 슬롯을 잡고 있다
    other = AiCallScheduler(scheduler_db_path(), limit=1, enable_heartbeat=False)
    held = other.acquire()
    done = threading.Event()
    with httpx.Client(transport=httpx.MockTransport(lambda _req: ernie_ok())) as http:
        client, _ = build_llm_client(settings, state_dir, http)

        def call() -> None:
            _ask(client, "공개 규정 글")
            done.set()

        worker = threading.Thread(target=call, daemon=True)
        worker.start()
        assert done.wait(timeout=2.0) is not waits
        held.release()  # 기다리던 호출도 슬롯이 풀리면 끝난다
        assert done.wait(timeout=2.0)
        worker.join(timeout=2.0)
        client.close()


# --- #122: lease를 잃어도 답을 쓰지 않고, 키 실패는 남긴다 ---


@pytest.mark.parametrize("status", [401, 429])
def test_key_failure_is_recorded_even_after_the_lease_was_lost(tmp_path, status):
    db = tmp_path / "scheduler.sqlite3"
    clock = FakeClock()
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
    mine = NvidiaKeyPool(db, creds, lease_ms=1_000, now_ms=clock, enable_heartbeat=False)
    other = NvidiaKeyPool(db, creds, lease_ms=1_000, now_ms=clock, enable_heartbeat=False)
    calls: list[str] = []

    def work(_res):
        calls.append("call")
        clock.advance(1_001)  # 응답이 늦어 lease가 끝났고
        other.reserve().release()  # 다른 프로세스가 그 키를 잠깐 가져갔다 돌려줬다
        raise KeyRejected(status, "거절", retry_after="30")

    with pytest.raises(KeyPoolGaveUp):
        mine.run_with_key(work, max_wait_s=10.0, sleep=lambda s: clock.advance(int(s * 1000)))

    # 다른 프로세스도 그 키의 상태를 본다: 401이면 꺼졌고, 429면 30초 쉬는 중이다
    expected = NvidiaAllKeysAuthError if status == 401 else NvidiaPoolBusyError
    with pytest.raises(expected):
        other.reserve()


class _LeaseLossRig:
    """heartbeat가 도는 키 풀·스케줄러로 만든 LlmClient와, 키를 가로채는 다른 프로세스."""

    def __init__(self, tmp_path, handler, *, slot_sleep=None):
        self.clock = FakeClock()
        self.db = tmp_path / "scheduler.sqlite3"
        creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
        lease = {"lease_ms": 1_000, "heartbeat_ms": 5, "now_ms": self.clock}
        self.pool = NvidiaKeyPool(self.db, creds, **lease)
        self.other = NvidiaKeyPool(self.db, creds, enable_heartbeat=False, now_ms=self.clock)
        self.other_holds = None
        scheduler_args = {"sleep": slot_sleep} if slot_sleep else {}
        self.scheduler = AiCallScheduler(self.db, limit=1, now_ms=self.clock, **scheduler_args)
        day = "2026-12-06"
        self.client = LlmClient(
            {},
            httpx.Client(transport=httpx.MockTransport(handler)),
            {"nvidia": Budget(tmp_path / "usage-nvidia.json", 50, day, "NVIDIA")},
            ResponseCache(tmp_path / "cache"),
            models=(NEMOTRON_NVIDIA,),
            sleep=self.sleep,
            clock=lambda: self.clock() / 1000.0,
            poll_interval=0.0,
            nvidia_pool=self.pool,
            scheduler=self.scheduler,
        )

    def sleep(self, seconds: float) -> None:
        self.clock.advance(int(seconds * 1000))
        if self.other_holds is not None:  # 다른 프로세스가 기다리는 동안 키를 돌려준다
            self.other_holds.release()
            self.other_holds = None

    def steal_key(self) -> None:
        """lease가 끝나도록 시계를 돌리고, 다른 프로세스가 키를 가져가게 한다."""
        self.clock.advance(1_001)
        self.other_holds = self.other.reserve()
        time.sleep(0.05)  # heartbeat가 상실을 알아챌 시간


def test_an_answer_received_after_the_key_lease_was_lost_is_not_used(tmp_path):
    replies = [nvidia_ok('{"ok": true}'), nvidia_ok('{"ok": false}')]
    rig = None

    def handler(_request):
        if len(replies) == 2:
            rig.steal_key()  # 첫 요청이 오래 걸리는 동안 lease를 잃었다
        return replies.pop(0)

    rig = _LeaseLossRig(tmp_path, handler)
    answer = rig.client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.data == {"ok": False}  # 첫 답은 버리고 다시 받은 답을 쓴다
    assert replies == []


def test_lease_loss_during_202_polling_drops_the_pending_answer(tmp_path):
    rig = None
    sent: list[str] = []

    def handler(request):
        sent.append(request.method)
        if len(sent) == 1:
            rig.steal_key()
            return httpx.Response(202, headers={"NVCF-REQID": "a" * 36})
        return nvidia_ok('{"ok": false}')

    rig = _LeaseLossRig(tmp_path, handler)
    answer = rig.client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.data == {"ok": False}
    assert sent == ["POST", "POST"]  # 상태를 묻지 않고 새 요청을 보냈다


def test_never_sends_with_a_key_another_process_now_holds(tmp_path):
    rig = None
    holder = None
    sent_while_other_holds: list[bool] = []

    def slot_sleep(_seconds: float) -> None:
        # 슬롯을 기다리는 동안 키 lease를 잃는다. 그 뒤 슬롯이 풀린다
        holder.release()
        rig.steal_key()

    def handler(_request):
        sent_while_other_holds.append(rig.other_holds is not None)
        return nvidia_ok()

    rig = _LeaseLossRig(tmp_path, handler, slot_sleep=slot_sleep)
    holder = AiCallScheduler(rig.db, limit=1, now_ms=rig.clock, enable_heartbeat=False).acquire()
    rig.client.complete_json(MESSAGES, "check", SCHEMA)
    # 잃은 키로는 보내지 않았다: 다른 프로세스가 키를 돌려준 뒤에야 한 번 보냈다
    assert sent_while_other_holds == [False]


# --- #123: 실제로 흐른 시간 기준 대기 상한, 슬롯을 먼저 받고 키는 나중에 ---


class _SlowWorld:
    """sleep은 짧게 끝나도(또는 0초여도) 다른 일(SQLite busy 재시도 등)로 시간이 흐르는 세상."""

    def __init__(self, per_look_s: float) -> None:
        self.now_s = 0.0
        self.per_look_s = per_look_s
        self.sleeps = 0

    def monotonic(self) -> float:
        self.now_s += self.per_look_s  # 시계를 볼 때마다 sleep 밖에서 시간이 흘렀다
        return self.now_s

    def sleep(self, _seconds: float) -> None:
        self.sleeps += 1


def test_key_wait_limit_counts_time_spent_outside_sleep(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
    world = _SlowWorld(per_look_s=50.0)
    pool = NvidiaKeyPool(db, creds, monotonic=world.monotonic, enable_heartbeat=False)
    other = NvidiaKeyPool(db, creds, enable_heartbeat=False)
    with other.reserve():  # 다른 프로세스가 키를 쥐고 있다(0.5초마다 다시 보라는 답)
        with pytest.raises(NvidiaPoolBusyError, match="대기 한도"):
            pool.wait_and_reserve(max_wait_s=120.0, sleep=world.sleep)
    # sleep 합(0.5초씩)이 아니라 실제로 흐른 시간(볼 때마다 50초)으로 120초를 넘겨 멈췄다
    assert world.sleeps <= 3


def test_slot_wait_gives_up_after_the_limit_and_leaves_the_queue(tmp_path):
    db = tmp_path / "scheduler.sqlite3"
    world = _SlowWorld(per_look_s=50.0)
    holder = AiCallScheduler(db, limit=1, enable_heartbeat=False)
    waiter = AiCallScheduler(
        db, limit=1, monotonic=world.monotonic, sleep=world.sleep, enable_heartbeat=False
    )
    with holder.acquire():
        with pytest.raises(SlotWaitTimeout, match="슬롯 대기 한도"):
            waiter.acquire(max_wait_s=120.0)
    assert world.sleeps <= 3
    impatient = AiCallScheduler(db, limit=1, sleep=world.sleep, enable_heartbeat=False)
    with impatient.acquire():  # 포기한 대기자는 대기열에 남지 않는다
        pass


def _nvidia_client(tmp_path, clock, *, key_wait_s=120.0, slot_wait_s=120.0, slot_sleep=None):
    db = tmp_path / "scheduler.sqlite3"
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
    seconds = lambda: clock() / 1000.0  # noqa: E731
    pool = NvidiaKeyPool(db, creds, now_ms=clock, monotonic=seconds, enable_heartbeat=False)
    scheduler = AiCallScheduler(
        db,
        limit=1,
        now_ms=clock,
        monotonic=seconds,
        sleep=slot_sleep or (lambda s: clock.advance(int(s * 1000))),
        enable_heartbeat=False,
    )
    return LlmClient(
        {},
        httpx.Client(transport=httpx.MockTransport(lambda _req: nvidia_ok())),
        {"nvidia": Budget(tmp_path / "usage-nvidia.json", 50, "2026-12-06", "NVIDIA")},
        ResponseCache(tmp_path / "cache"),
        models=(NEMOTRON_NVIDIA,),
        sleep=lambda s: clock.advance(int(s * 1000)),
        clock=seconds,
        nvidia_pool=pool,
        scheduler=scheduler,
        max_pool_wait_s=key_wait_s,
        max_slot_wait_s=slot_wait_s,
    )


def test_key_wait_and_slot_wait_fail_with_different_reasons(tmp_path):
    clock = FakeClock()
    db = tmp_path / "scheduler.sqlite3"
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]

    other_pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)
    with other_pool.reserve():  # 키를 다른 프로세스가 쥐고 놓지 않는다
        client = _nvidia_client(tmp_path / "a", clock, key_wait_s=5.0)
        client.nvidia_pool = NvidiaKeyPool(
            db, creds, now_ms=clock, monotonic=lambda: clock() / 1000.0, enable_heartbeat=False
        )
        with pytest.raises(LlmError, match="키 대기 한도"):
            client.complete_json(MESSAGES, "check", SCHEMA)

    holder = AiCallScheduler(tmp_path / "b" / "scheduler.sqlite3", limit=1, enable_heartbeat=False)
    with holder.acquire():  # 슬롯을 다른 프로세스가 쥐고 놓지 않는다
        client = _nvidia_client(tmp_path / "b", clock, slot_wait_s=5.0)
        with pytest.raises(LlmError, match="슬롯 대기 한도"):
            client.complete_json(MESSAGES, "check", SCHEMA)


def test_the_key_stays_free_while_waiting_for_a_call_slot(tmp_path):
    clock = FakeClock()
    db = tmp_path / "scheduler.sqlite3"
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
    other_pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)
    holder = AiCallScheduler(db, limit=1, enable_heartbeat=False).acquire()
    other_got_the_key: list[bool] = []

    def slot_sleep(seconds: float) -> None:
        clock.advance(int(seconds * 1000))
        try:
            other_pool.reserve().release()  # 슬롯을 기다리는 동안 다른 프로세스가 키를 쓸 수 있다
            other_got_the_key.append(True)
        except NvidiaPoolBusyError:
            other_got_the_key.append(False)
        holder.release()

    client = _nvidia_client(tmp_path, clock, slot_sleep=slot_sleep)
    client.complete_json(MESSAGES, "check", SCHEMA)
    assert other_got_the_key == [True]


def test_a_slot_lost_while_waiting_for_a_key_is_not_used_to_send(tmp_path):
    clock = FakeClock()
    db = tmp_path / "scheduler.sqlite3"
    creds = [NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-1")]
    other_pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)
    other_slots = AiCallScheduler(db, limit=1, now_ms=clock, enable_heartbeat=False)
    held = {"key": other_pool.reserve(), "slot": None, "other_has_slot": False}

    def key_sleep(seconds: float) -> None:
        # 키를 기다리는 동안 슬롯 lease가 끝나 다른 프로세스가 슬롯을 가져갔다
        clock.advance(int(seconds * 1000) + 1_001)
        if held["slot"] is None:
            held["slot"] = other_slots.acquire()
            held["other_has_slot"] = True
            time.sleep(0.05)  # heartbeat가 상실을 알아챌 시간
        elif held["other_has_slot"]:
            held["slot"].release()
            held["other_has_slot"] = False
        held["key"].release()

    sent_while_other_has_slot: list[bool] = []

    def handler(_request):
        sent_while_other_has_slot.append(held["other_has_slot"])
        return nvidia_ok()

    pool = NvidiaKeyPool(db, creds, now_ms=clock, enable_heartbeat=False)
    scheduler = AiCallScheduler(db, limit=1, lease_ms=1_000, heartbeat_ms=5, now_ms=clock)
    client = LlmClient(
        {},
        httpx.Client(transport=httpx.MockTransport(handler)),
        {"nvidia": Budget(tmp_path / "usage-nvidia.json", 50, "2026-12-06", "NVIDIA")},
        ResponseCache(tmp_path / "cache"),
        models=(NEMOTRON_NVIDIA,),
        sleep=key_sleep,
        clock=lambda: clock() / 1000.0,
        nvidia_pool=pool,
        scheduler=scheduler,
    )
    client.complete_json(MESSAGES, "check", SCHEMA)
    assert sent_while_other_has_slot == [False]  # 잃은 슬롯으로는 보내지 않았다
    # 보내지 않은 시도는 하루 한도와 요청 수에 잡히지 않는다
    assert (client.budgets["nvidia"].used, client.usage.requests) == (1, 1)


# --- #124: 모델 한 번 호출이 보내는 실제 요청 수의 상한 ---


def _count_nvidia_posts(tmp_path, pattern):
    """키 2개, 재시도 2회. `pattern`을 되풀이하는 NVIDIA에 한 번 물었을 때 보낸 요청 수."""
    clock = FakeClock()
    db = tmp_path / "scheduler.sqlite3"
    creds = [
        NvidiaCredential("NVIDIA_API_KEY_1", "testkey-nvapi-secret-1"),
        NvidiaCredential("NVIDIA_API_KEY_2", "testkey-nvapi-secret-2"),
    ]
    replies = itertools.cycle(pattern)
    posts: list[str] = []

    def handler(request):
        posts.append(request.headers["Authorization"])
        status, retry_after = next(replies)
        headers = {"Retry-After": retry_after} if retry_after else {}
        detail = {"detail": "testkey-nvapi-secret-1 거절"}
        return httpx.Response(status, json=detail, headers=headers)

    def sleep(seconds: float) -> None:
        clock.advance(int(seconds * 1000))

    client = LlmClient(
        {},
        httpx.Client(transport=httpx.MockTransport(handler)),
        {"nvidia": Budget(tmp_path / "usage-nvidia.json", 1_000, "2026-12-06", "NVIDIA")},
        ResponseCache(tmp_path / "cache"),
        models=(NEMOTRON_NVIDIA,),
        sleep=sleep,
        clock=lambda: clock() / 1000.0,
        nvidia_pool=NvidiaKeyPool(
            db, creds, now_ms=clock, monotonic=lambda: clock() / 1000.0, enable_heartbeat=False
        ),
        scheduler=AiCallScheduler(db, limit=1, now_ms=clock, enable_heartbeat=False),
    )
    with pytest.raises(LlmError):
        client.complete_json(MESSAGES, "check", SCHEMA)
    for failure in client.usage.failures:  # 실패 문장에 키가 드러나지 않는다
        assert "testkey-nvapi-secret" not in failure
    return len(posts)


# 키 2개(K), 일시적 오류 재시도 2회(시도 3번), 429 재시도 2회일 때의 손 계산.
# 한 시도: 401은 키마다 1번(2) + 403은 키마다 1번(2) + 429는 2+(2-1)=3번, 그리고 첫 요청 1번
# → 최대 8회. 시도 3번이면 최대 24회(README의 3×(3K+2)).
UPPER_BOUND = 24


@pytest.mark.parametrize(
    ("pattern", "posts"),
    [
        ([(429, "1")], 4),  # 429만: 첫 요청 + 다른 키·재시도 3번, 그 뒤 포기(다시 시도하지 않음)
        ([(503, None)], 3),  # 5xx만: 일시적 오류 재시도로 3번
        ([(429, "1"), (429, "1"), (429, "1"), (503, None)], 12),  # 시도마다 429 3번 + 5xx
        ([(401, None)], 2),  # 401만: 키 2개를 끄고 포기
    ],
)
def test_one_model_call_never_sends_more_than_the_documented_bound(tmp_path, pattern, posts):
    sent = _count_nvidia_posts(tmp_path, pattern)
    assert sent == posts
    assert sent <= UPPER_BOUND


@pytest.mark.parametrize("status", [429, 503])
def test_one_retries_setting_bounds_both_transient_and_rate_limit_retries(tmp_path, status):
    """재시도 수는 설정 객체 한 곳에서 정한다: 0이면 5xx든 429든 한 번만 보낸다."""
    clock = FakeClock()
    posts: list[int] = []

    def handler(_request):
        posts.append(status)
        return httpx.Response(status, json={"detail": "거절"}, headers={"Retry-After": "1"})

    settings = LlmSettings.from_env({"NVIDIA_API_KEY": "testkey-nvapi-1"}, api="nvidia", retries=0)
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        client, _ = build_llm_client(
            settings, tmp_path, http, now_ms=clock, sleep=lambda s: clock.advance(int(s * 1000))
        )
        with client, pytest.raises(LlmError):
            _ask(client, "공개 규정 글")
    assert len(posts) == 1
