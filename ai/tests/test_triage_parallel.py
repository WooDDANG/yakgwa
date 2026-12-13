"""분류 호출의 병렬화: 묶음끼리 함께 부르되 결과는 입력 순서·내용 그대로다(실제 모델 호출 없음)."""

import json
import re
import threading
import time
from types import SimpleNamespace

import httpx
import pytest
from test_triage import EN, EN_2024, JP, JP_2020, NOW, page_change

from checker import triage as triage_module
from checker.triage import triage
from llm.client import (
    Budget,
    BudgetExhausted,
    LlmAnswer,
    LlmClient,
    LlmError,
    LlmUsage,
)
from llm.nvidia_scheduler import AiCallScheduler

ANSWERS = {EN: EN_2024, JP: JP_2020}


def answer_for(user: str) -> dict:
    """프롬프트의 `Change N`에 해당하는 손으로 쓴 답만 고른다."""
    numbers = {int(n) for n in re.findall(r"^Change (\d+)", user, re.M)}
    rows = ANSWERS[user.split()[1]]
    return {"items": [row for row in rows if row["change"] in numbers]}


class FakeClient:
    """complete_json이 겹쳐 불리는 수를 재는 가짜 클라이언트. `act`로 호출마다 동작을 바꾼다."""

    def __init__(self, concurrency, act=None, hold=0.0):
        self.concurrency = concurrency
        self.act = act
        self.hold = hold
        self.usage = LlmUsage()
        self.budgets = {}
        self.lock = threading.Condition()
        self.calls = []  # 부른 순서대로 (출처, 첫 구간 번호)
        self.running = 0
        self.peak = 0

    def complete_json(self, messages, name, schema, max_tokens=0):
        user = messages[1]["content"]
        with self.lock:
            self.calls.append((user.split()[1], int(re.search(r"^Change (\d+)", user, re.M)[1])))
            number = len(self.calls)
            self.running += 1
            self.peak = max(self.peak, self.running)
            self.lock.notify_all()
            # 동시 수가 설정값까지 오를 때까지(최대 2초) 서로 기다린다
            self.lock.wait_for(lambda: self.running >= self.concurrency, timeout=2)
        try:
            if self.act is not None:
                self.act(number)
            time.sleep(self.hold / number)  # 먼저 부른 묶음이 더 늦게 끝나게 한다
            return LlmAnswer(answer_for(user), "fake", "fake")
        finally:
            with self.lock:
                self.running -= 1
                self.lock.notify_all()


@pytest.fixture
def two_sources(sources, page, monkeypatch):
    monkeypatch.setattr(triage_module, "MAX_CHANGES_PER_CALL", 2)  # 묶음을 여럿으로 만든다
    en = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    jp = page_change(sources, page, JP, "ncd_jp_shinsei5_2019-12-23", "ncd_jp_shinsei5_2020-03-30")
    return sources, [en, jp]


def run(two_sources, client):
    sources, outcomes = two_sources
    return triage(outcomes, None, None, sources, client, NOW)


def test_calls_overlap_up_to_the_configured_concurrency(two_sources):
    client = FakeClient(concurrency=4)
    run(two_sources, client)
    assert len(client.calls) > 4 and client.peak == 4


def test_concurrency_one_calls_in_order(two_sources):
    client = FakeClient(concurrency=1)
    run(two_sources, client)
    assert client.peak == 1
    assert client.calls == sorted(client.calls, key=lambda call: (call[0] != EN, call[1]))


def test_result_is_the_same_as_the_sequential_one_and_in_input_order(two_sources):
    one = run(two_sources, FakeClient(concurrency=1))
    four = run(two_sources, FakeClient(concurrency=4, hold=0.2))  # 앞 묶음이 더 늦게 끝난다
    assert one.needs_review and one.dismissed
    assert four.changes == one.changes
    assert four.needs_review == one.needs_review
    assert four.dismissed == one.dismissed
    assert four.handled_sources == one.handled_sources
    assert four.skipped == one.skipped
    assert four.replaced_reviews == one.replaced_reviews


def test_limit_stops_the_chunks_not_yet_sent_and_keeps_the_sent_ones(two_sources):
    started = threading.Event()

    def act(number):
        if number == 1:  # 둘째가 보내진 뒤에 한도에 닿는다
            started.wait(2)
            raise BudgetExhausted("오늘 한도를 다 썼다")
        started.set()
        time.sleep(0.3)  # 첫 호출이 한도에 닿을 때까지 이 호출은 진행 중이다

    client = FakeClient(concurrency=2, act=act)
    result = run(two_sources, client)
    assert len(client.calls) == 2  # 나머지 묶음은 부르지 않았다
    assert "한도" in result.skipped[EN]
    assert result.dismissed  # 이미 보낸 둘째 묶음의 답은 쓴다
    assert result.needs_review  # 보내지 않은 구간은 사람에게 간다
    assert JP not in result.handled_sources and "한도" in result.skipped[JP]


def test_one_failed_call_does_not_drop_the_others(two_sources):
    def act(number):
        if number == 2:
            raise LlmError("모델 오류")

    client = FakeClient(concurrency=3, act=act)
    result = run(two_sources, client)
    assert len(client.calls) > 3  # 실패 뒤에도 나머지를 모두 부른다
    assert "모델 오류" in result.skipped[EN]
    assert result.dismissed  # 성공한 묶음의 결과는 남는다
    assert result.handled_sources == {EN, JP}


def real_client(tmp_path, daily, concurrency):
    """가짜 서버에 묶는 진짜 LlmClient와 진짜 슬롯 스케줄러."""
    seen = []

    def handler(request):
        body = json.loads(request.content)
        seen.append(1)
        time.sleep(0.02)
        content = json.dumps(answer_for(body["messages"][1]["content"]))
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "provider": "Nvidia",
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 300},
            },
        )

    budget = Budget(tmp_path / "usage.json", daily, today="2026-12-02")
    scheduler = AiCallScheduler(tmp_path / "scheduler.db", limit=concurrency)
    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        budget,
        scheduler=scheduler,
        min_interval=0,
        sleep=lambda seconds: None,
    )
    return SimpleNamespace(client=client, budget=budget, seen=seen)


def test_real_client_counts_stay_exact_under_parallel_calls(two_sources, tmp_path):
    rig = real_client(tmp_path, daily=100, concurrency=4)
    with rig.client:
        assert rig.client.concurrency == 4
        result = run(two_sources, rig.client)
    sent = len(rig.seen)
    assert sent > 4
    assert rig.client.usage.requests == sent == rig.budget.used
    assert rig.client.usage.prompt_tokens == 1000 * sent
    assert rig.client.usage.completion_tokens == 300 * sent
    assert sum(result.usage["providers"].values()) == sent
    assert result.usage["requests"] == sent


def test_real_client_daily_limit_holds_under_parallel_calls(two_sources, tmp_path):
    rig = real_client(tmp_path, daily=3, concurrency=4)
    with rig.client:
        result = run(two_sources, rig.client)
    assert len(rig.seen) == rig.budget.used == 3  # 한도를 넘겨 보내지 않는다
    assert "한도" in result.skipped[EN]
    assert result.needs_review  # 부르지 못한 구간은 사람 확인으로 남는다
