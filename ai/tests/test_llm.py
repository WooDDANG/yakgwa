"""LLM 호출부: 모델 고정, 재시도, 예비 모델, API별 하루 한도, NVIDIA의 202(처리 중), 캐시.

네트워크 없음, 가짜 키.
"""

import json

import httpx
import pytest

from llm.client import (
    BACKUP,
    NEMOTRON,
    NEMOTRON_NVIDIA,
    NVIDIA,
    OPENROUTER,
    PRIMARY,
    Budget,
    BudgetExhausted,
    LlmClient,
    LlmCutOff,
    LlmError,
    LlmSettings,
    choose_models,
    make_budget,
    merge_usage,
)
from llm.env import env_value

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["ok"],
    "properties": {"ok": {"type": "boolean"}},
}
MESSAGES = [{"role": "user", "content": "공개 규정 글"}]


def reply(content='{"ok": true}', status=200, headers=None, model=None):
    body = {
        "model": model or PRIMARY.id,
        "provider": "Nvidia",
        "choices": [{"message": {"content": content}}],
        "usage": {"prompt_tokens": 120, "completion_tokens": 8},
    }
    return httpx.Response(status, json=body, headers=headers)


def error(status, message="busy", headers=None):
    return httpx.Response(
        status, json={"error": {"code": status, "message": message}}, headers=headers
    )


def make_client(tmp_path, responses, limit=10):
    seen = []
    replies = iter(responses)

    def handler(request):
        seen.append(request)
        return next(replies)

    sleeps = []
    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", limit, today="2026-12-02"),
        sleep=sleeps.append,
        clock=lambda: 0.0,
    )
    return client, seen, sleeps


def test_request_pins_model_and_provider(tmp_path):
    client, seen, _ = make_client(tmp_path, [reply()])
    answer = client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.data == {"ok": True} and answer.model == PRIMARY.id
    body = json.loads(seen[0].content)
    assert body["model"] == "nvidia/nemotron-3.5-super-vl:free"
    assert body["provider"] == {
        "order": ["nvidia"],
        "allow_fallbacks": False,
        "require_parameters": True,
    }
    assert body["response_format"]["json_schema"] == {
        "name": "check",
        "strict": True,
        "schema": SCHEMA,
    }
    assert body["temperature"] == 0 and body["seed"] == 7
    assert seen[0].headers["Authorization"] == "Bearer test-key"
    assert seen[0].headers["X-Title"] == "yakgwa-change-checker"
    assert set(body) == {
        "model",
        "messages",
        "temperature",
        "max_tokens",
        "response_format",
        "provider",
        "seed",
    }
    assert client.usage.prompt_tokens == 120 and client.usage.requests == 1


def test_same_request_is_called_again_without_a_cache(tmp_path):
    # 같은 요청도 매번 새로 부른다
    client, seen, _ = make_client(tmp_path, [reply(), reply()])
    client.complete_json(MESSAGES, "check", SCHEMA)
    client.complete_json(MESSAGES, "check", SCHEMA)
    assert len(seen) == 2 and client.budgets["openrouter"].used == 2


def test_rate_limit_is_retried_after_the_wait_the_server_asks(tmp_path):
    client, seen, sleeps = make_client(
        tmp_path, [error(429, headers={"Retry-After": "4"}), reply()]
    )
    assert client.complete_json(MESSAGES, "check", SCHEMA).data == {"ok": True}
    assert 4.0 in sleeps
    assert client.usage.requests == 2 and client.budgets["openrouter"].used == 2


def test_backup_model_answers_when_primary_keeps_failing(tmp_path):
    responses = [error(429)] * 3 + [reply(model=BACKUP.id)]
    client, seen, _ = make_client(tmp_path, responses)
    answer = client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.model == BACKUP.id
    backup_body = json.loads(seen[-1].content)
    assert backup_body["provider"]["order"] == [BACKUP.provider] and "seed" not in backup_body
    assert len(client.usage.failures) == 1


def test_answer_that_is_not_json_moves_to_backup(tmp_path):
    client, seen, _ = make_client(
        tmp_path, [reply("I think yes"), reply('```json\n{"ok": true}\n```')]
    )
    assert client.complete_json(MESSAGES, "check", SCHEMA).model == BACKUP.id


def test_key_error_stops_without_trying_backup(tmp_path):
    client, seen, _ = make_client(tmp_path, [error(401, "No auth credentials found")])
    with pytest.raises(LlmError, match="401"):
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert len(seen) == 1


def test_daily_limit_stops_requests(tmp_path):
    client, seen, _ = make_client(tmp_path, [error(503), reply()], limit=1)
    with pytest.raises(BudgetExhausted):
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert len(seen) == 1
    stored = json.loads((tmp_path / "usage.json").read_text())
    assert stored == {"2026-12-02": {"requests": 1}}


def test_api_key_from_environment_or_env_file(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    assert env_value(tmp_path, "OPENROUTER_API_KEY") is None
    (tmp_path / ".env").write_text("﻿OTHER=1\nexport OPENROUTER_API_KEY='testkey-sk-or-test'\n")
    assert env_value(tmp_path, "OPENROUTER_API_KEY") == "testkey-sk-or-test"
    (tmp_path / ".env").write_text("OPENROUTER_API_KEY=\n")
    assert env_value(tmp_path, "OPENROUTER_API_KEY") is None
    monkeypatch.setenv("OPENROUTER_API_KEY", "testkey-from-env")
    assert env_value(tmp_path, "OPENROUTER_API_KEY") == "testkey-from-env"


def cut_off(model=None):
    """추론이 max_tokens를 넘어 잘린 답."""
    body = reply(model=model).json()
    body["choices"][0]["finish_reason"] = "length"
    return httpx.Response(200, json=body)


def test_cut_off_answer_moves_to_backup_and_reasoning_tokens_are_counted(tmp_path):
    good = reply(model=BACKUP.id).json()
    good["usage"]["completion_tokens_details"] = {"reasoning_tokens": 5}
    client, seen, _ = make_client(tmp_path, [cut_off(), httpx.Response(200, json=good)])
    answer = client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.model == BACKUP.id and answer.reasoning_tokens == 5
    assert "잘렸다" in client.usage.failures[0]
    assert client.usage.as_dict()["reasoning_tokens"] == 5
    assert client.usage.prompt_tokens == 240  # 잘린 답도 토큰을 썼다


def test_cut_off_on_every_model_asks_the_caller_to_split(tmp_path):
    client, seen, _ = make_client(tmp_path, [cut_off(), cut_off(BACKUP.id)])
    with pytest.raises(LlmCutOff, match="잘렸다"):
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert len(seen) == 2 and client.budgets["openrouter"].used == 2
    assert client.usage.completion_tokens == 16 and client.usage.models == {}


def test_key_error_after_a_cut_off_is_not_a_reason_to_split(tmp_path):
    client, seen, _ = make_client(tmp_path, [cut_off(), error(401, "bad key")])
    with pytest.raises(LlmError) as raised:
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert not isinstance(raised.value, LlmCutOff) and "401" in str(raised.value)


# --- NVIDIA API 카탈로그(build.nvidia.com) ---

REQUEST_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6"


def nvidia_reply(content='{"ok": true}'):
    """NVIDIA의 답: provider가 없고, 추론은 reasoning_content에 따로 온다."""
    message = {"content": content, "reasoning_content": "생각"}
    body = {
        "model": NEMOTRON_NVIDIA.id,
        "choices": [{"message": message, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": 130,
            "completion_tokens": 40,
            "completion_tokens_details": {"reasoning_tokens": 30},
        },
    }
    return httpx.Response(200, json=body)


def pending(request_id=REQUEST_ID):
    """답이 늦을 때 NVIDIA가 주는 202(처리 중)."""
    headers = {"NVCF-REQID": request_id, "NVCF-STATUS": "pending-evaluation"}
    return httpx.Response(202, json={}, headers=headers)


def two_apis(tmp_path, responses, nvidia_limit=10, openrouter_limit=10):
    """점검기의 기본 구성: NVIDIA의 Nemotron, 안 되면 OpenRouter의 예비 모델."""
    seen, sleeps = [], []
    replies = iter(responses)

    def handler(request):
        seen.append(request)
        return next(replies)

    day = "2026-12-03"
    client = LlmClient(
        {"nvidia": "testkey-nvapi-test", "openrouter": "testkey-sk-or-test"},
        httpx.Client(transport=httpx.MockTransport(handler)),
        {
            "nvidia": Budget(tmp_path / "usage-nvidia.json", nvidia_limit, day, "NVIDIA"),
            "openrouter": Budget(tmp_path / "usage.json", openrouter_limit, day, "OpenRouter"),
        },
        models=(NEMOTRON_NVIDIA, BACKUP),
        sleep=sleeps.append,
        clock=lambda: 0.0,
    )
    return client, seen, sleeps


def test_nvidia_request_has_only_fields_nvidia_accepts(tmp_path):
    client, seen, _ = two_apis(tmp_path, [nvidia_reply()])
    answer = client.complete_json(MESSAGES, "check", SCHEMA)
    assert answer.data == {"ok": True} and answer.model == NEMOTRON_NVIDIA.id
    assert answer.served_by == f"{NEMOTRON_NVIDIA.id} @ NVIDIA" and answer.reasoning_tokens == 30
    request = seen[0]
    assert str(request.url) == "https://integrate.api.nvidia.com/v1/chat/completions"
    assert request.headers["Authorization"] == "Bearer testkey-nvapi-test"
    assert "X-Title" not in request.headers
    body = json.loads(request.content)
    # NVIDIA는 모르는 필드(OpenRouter의 provider)가 있으면 요청을 받지 않는다
    fields = {"model", "messages", "temperature", "max_tokens", "response_format", "seed"}
    assert set(body) == fields
    assert body["model"] == "nvidia/nemotron-3.5-super-vl-120b-a12b"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert (body["temperature"], body["seed"]) == (0, 7)
    assert client.budgets["nvidia"].used == 1 and client.budgets["openrouter"].used == 0


def test_pending_nvidia_answer_is_fetched_from_the_status_address(tmp_path):
    client, seen, sleeps = two_apis(tmp_path, [pending(), pending(), nvidia_reply()])
    assert client.complete_json(MESSAGES, "check", SCHEMA).data == {"ok": True}
    assert [request.method for request in seen] == ["POST", "GET", "GET"]
    assert str(seen[1].url) == f"https://integrate.api.nvidia.com/v1/status/{REQUEST_ID}"
    assert seen[1].headers["Authorization"] == "Bearer testkey-nvapi-test"
    assert sleeps == [5.0, 5.0]
    # 답을 묻는 것은 새 요청이 아니다
    assert client.usage.requests == 1 and client.budgets["nvidia"].used == 1


def test_pending_answer_with_a_strange_request_id_is_not_followed(tmp_path):
    client, seen, _ = two_apis(tmp_path, [pending("../../v1/models"), reply(model=BACKUP.id)])
    assert client.complete_json(MESSAGES, "check", SCHEMA).model == BACKUP.id
    assert [request.method for request in seen] == ["POST", "POST"]
    assert "요청 id" in client.usage.failures[0]


def test_waiting_for_a_pending_answer_has_an_end(tmp_path):
    client, seen, sleeps = two_apis(tmp_path, [pending()] * 4 + [reply(model=BACKUP.id)])
    client.max_polls = 3
    assert client.complete_json(MESSAGES, "check", SCHEMA).model == BACKUP.id
    assert "3번" in client.usage.failures[0]
    assert sleeps == [5.0, 5.0, 5.0, 3.2]  # 세 번 묻고, 예비 모델 전에 요청 간격


def test_key_error_on_one_api_leaves_the_other_working(tmp_path):
    bad_key = httpx.Response(401, json={"title": "Unauthorized", "detail": "Invalid API key"})
    responses = [bad_key, reply(model=BACKUP.id), reply(model=BACKUP.id)]
    client, seen, _ = two_apis(tmp_path, responses)
    assert client.complete_json(MESSAGES, "check", SCHEMA).model == BACKUP.id
    assert "Invalid API key" in client.usage.failures[0]
    assert "NVIDIA_API_KEY" in client.usage.failures[0]
    # 다음 묶음부터는 키가 틀린 NVIDIA를 부르지 않는다
    other = [{"role": "user", "content": "다른 규정 글"}]
    assert client.complete_json(other, "check", SCHEMA).model == BACKUP.id
    hosts = [request.url.host for request in seen]
    assert hosts == ["integrate.api.nvidia.com", "openrouter.ai", "openrouter.ai"]


def test_other_api_key_in_an_error_reply_is_not_kept_in_failures(tmp_path):
    # NVIDIA에 보낸 요청의 오류 답에 OpenRouter 키가 들어 있다(#121 회귀: 그 요청의 키만 가렸다)
    leaked = error(500, "upstream said testkey-sk-or-test")
    client, _, _ = two_apis(tmp_path, [leaked] * 3 + [reply(model=BACKUP.id)])
    assert client.complete_json(MESSAGES, "check", SCHEMA).model == BACKUP.id
    assert "[REDACTED]" in client.usage.failures[0]
    assert "testkey-sk-or-test" not in client.usage.failures[0]


def test_each_api_has_its_own_daily_limit(tmp_path):
    responses = [nvidia_reply(), reply(model=BACKUP.id)]
    client, seen, _ = two_apis(tmp_path, responses, nvidia_limit=1, openrouter_limit=1)
    first = client.complete_json(MESSAGES, "check", SCHEMA)
    second = client.complete_json([{"role": "user", "content": "둘째"}], "check", SCHEMA)
    assert (first.model, second.model) == (NEMOTRON_NVIDIA.id, BACKUP.id)
    with pytest.raises(BudgetExhausted, match="NVIDIA 요청 한도") as raised:
        client.complete_json([{"role": "user", "content": "셋째"}], "check", SCHEMA)
    assert "OpenRouter 요청 한도" in str(raised.value) and len(seen) == 2
    for name in ("usage-nvidia.json", "usage.json"):
        assert json.loads((tmp_path / name).read_text()) == {"2026-12-03": {"requests": 1}}
    left = client.usage.as_dict(client.budgets)["requests_left_today"]
    assert left == {"nvidia": 0, "openrouter": 0}


def test_nvidia_comes_first_when_its_key_is_saved():
    both = {"nvidia": "testkey-nvapi-test", "openrouter": "testkey-sk-or-test"}
    assert choose_models("auto", both) == (NEMOTRON_NVIDIA, BACKUP)
    assert choose_models("auto", {"openrouter": "testkey-sk-or-test"}) == (NEMOTRON, BACKUP)
    assert choose_models("auto", {"nvidia": "testkey-nvapi-test"}) == (NEMOTRON_NVIDIA,)
    assert choose_models("openrouter", both) == (NEMOTRON, BACKUP)
    assert choose_models("auto", {}) == ()
    with pytest.raises(ValueError):
        choose_models("other", both)


def test_both_keys_are_read_by_name_and_usage_files_stay_apart(tmp_path, monkeypatch):
    for api in (NVIDIA, OPENROUTER):
        monkeypatch.delenv(api.key_name, raising=False)
    (tmp_path / ".env").write_text(
        "OPENROUTER_API_KEY=testkey-sk-or-test\nNVIDIA_API_KEY=testkey-nvapi-test\n"
    )
    assert env_value(tmp_path, NVIDIA.key_name) == "testkey-nvapi-test"
    assert LlmSettings.from_repo(tmp_path).keys == {
        "nvidia": "testkey-nvapi-test",
        "openrouter": "testkey-sk-or-test",
    }
    (tmp_path / ".env").write_text("NVIDIA_API_KEY=\nOPENROUTER_API_KEY=testkey-sk-or-test\n")
    assert LlmSettings.from_repo(tmp_path).keys == {"openrouter": "testkey-sk-or-test"}
    assert make_budget(tmp_path, OPENROUTER).path == tmp_path / "usage.json"  # 이전 기록 그대로
    nvidia = make_budget(tmp_path, NVIDIA)
    assert (nvidia.path.name, nvidia.daily_limit) == ("usage-nvidia.json", 300)


def test_usage_of_each_client_adds_up_to_one_run_usage():
    """실행 하나가 쓴 클라이언트(점검기, 연구 에이전트)마다의 사용량을 하나로 합친다(시험용 값)."""
    checker = {
        "requests": 1,
        "cached": 0,
        "prompt_tokens": 2713,
        "completion_tokens": 11097,
        "reasoning_tokens": 9000,
        "models": {NEMOTRON_NVIDIA.id: 1},
        "failures": [],
        "providers": {"nvidia": 1},
        "estimated_cost_usd": 0.0,
        "max_cost_usd": 1.0,
        "cost_limit_reached": False,
        "requests_left_today": {"nvidia": 297, "openrouter": 40},
    }
    research = {
        "requests": 3,
        "cached": 0,
        "prompt_tokens": 500,
        "completion_tokens": 40,
        "reasoning_tokens": 0,
        "models": {NEMOTRON_NVIDIA.id: 1, PRIMARY.id: 1},
        "failures": [f"{NEMOTRON_NVIDIA.id}: HTTP 500"],
        "providers": {"nvidia": 1, "openrouter": 1},
        "estimated_cost_usd": 0.0001234,
        "max_cost_usd": 1.0,
        "cost_limit_reached": True,
        "requests_left_today": {"nvidia": 299},
    }
    assert merge_usage(checker, None, research) == {
        "requests": 4,
        "cached": 0,
        "prompt_tokens": 3213,
        "completion_tokens": 11137,
        "reasoning_tokens": 9000,
        "models": {NEMOTRON_NVIDIA.id: 2, PRIMARY.id: 1},
        "failures": [f"{NEMOTRON_NVIDIA.id}: HTTP 500"],
        "providers": {"nvidia": 2, "openrouter": 1},
        "estimated_cost_usd": 0.000123,
        "max_cost_usd": 1.0,
        "cost_limit_reached": True,
        "requests_left_today": {"nvidia": 297, "openrouter": 40},  # API마다 가장 작은 값
    }
    assert merge_usage(None, {}) is None
    # 어느 사용량에도 없는 선택 필드는 만들지 않는다(계약의 LlmUsage는 다른 필드를 받지 않는다)
    assert merge_usage({"requests": 2, "models": {PRIMARY.id: 2}}) == {
        "requests": 2,
        "cached": 0,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "reasoning_tokens": 0,
        "models": {PRIMARY.id: 2},
        "failures": [],
    }
