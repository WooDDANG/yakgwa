"""팀 모델 설정(#191): 공급자·모델·코드 수정 시도 횟수·실행당 비용 한도와 사용량 기록.

네트워크 없음, 가짜 키와 가짜 응답.
"""

import json
import re
from pathlib import Path

import httpx
import pytest

from llm.client import (
    ERNIE,
    GPT_4O_MINI,
    NEMOTRON,
    NEMOTRON_NVIDIA,
    NVIDIA,
    OPENAI,
    OPENROUTER,
    Budget,
    BudgetExhausted,
    CostLimitReached,
    LlmClient,
    LlmSettings,
    ModelChoice,
    build_llm_client,
    choose_models,
)
from llm.pricing import FREE, Price

AI = Path(__file__).resolve().parent.parent
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["ok"],
    "properties": {"ok": {"type": "boolean"}},
}
MESSAGES = [{"role": "user", "content": "공개 규정 글"}]
SETTING_NAMES = (
    "LLM_PROVIDER",
    "LLM_MODEL",
    "MAX_RETRY_COUNT",
    "MAX_COST_USD",
    "LLM_PRICE_INPUT_PER_MTOK",
    "LLM_PRICE_OUTPUT_PER_MTOK",
    "OPENAI_API_KEY",
)


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    for name in (*SETTING_NAMES, "NVIDIA_API_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.delenv(name, raising=False)


def settings_from(tmp_path, env_text="", **fields):
    (tmp_path / ".env").write_text(env_text, encoding="utf-8")
    return LlmSettings.from_repo(tmp_path, **fields)


# ---- 읽기와 기본값 ----


def test_defaults_when_nothing_is_set(tmp_path):
    settings = settings_from(tmp_path)
    assert (settings.api, settings.models) == ("auto", None)
    assert settings.max_retry_count == 3 and settings.max_cost_usd == 1.0


def test_reads_the_four_settings_from_env_file_and_environment_wins(tmp_path, monkeypatch):
    text = "LLM_PROVIDER=openrouter\nMAX_RETRY_COUNT=2\nMAX_COST_USD=0.5\nLLM_MODEL=a/b:free\n"
    settings = settings_from(tmp_path, text)
    assert settings.api == "openrouter" and settings.max_retry_count == 2
    assert settings.max_cost_usd == 0.5
    assert [m.id for m in settings.models] == ["a/b:free"]
    monkeypatch.setenv("MAX_RETRY_COUNT", "1")
    monkeypatch.setenv("LLM_PROVIDER", "nvidia")
    monkeypatch.setenv("LLM_MODEL", "nvidia/x")
    settings = settings_from(tmp_path, text)
    assert settings.max_retry_count == 1 and settings.api == "nvidia"
    assert [m.id for m in settings.models] == ["nvidia/x"] and settings.models[0].api == NVIDIA


def test_provider_names_are_case_insensitive_and_blank_means_unset(tmp_path):
    assert settings_from(tmp_path, "LLM_PROVIDER=NVIDIA\n").api == "nvidia"
    assert settings_from(tmp_path, "LLM_PROVIDER=\nMAX_COST_USD=\n").api == "auto"


def test_known_models_keep_their_definitions(tmp_path):
    ids = f"LLM_PROVIDER=nvidia\nLLM_MODEL={NEMOTRON_NVIDIA.id}\n"
    assert settings_from(tmp_path, ids).models == (NEMOTRON_NVIDIA,)
    assert settings_from(tmp_path, "LLM_PROVIDER=openai\nLLM_MODEL=gpt-4o-mini\n").models == (
        GPT_4O_MINI,
    )


def test_provider_alone_picks_the_default_models():
    both = {"nvidia": "testkey-n", "openrouter": "testkey-o", "openai": "testkey-a"}
    assert choose_models("openai", both) == (GPT_4O_MINI,)
    assert choose_models("openai", {"nvidia": "testkey-n"}) == ()
    assert choose_models("auto", both) == (
        NEMOTRON_NVIDIA,
        ERNIE,
    )  # auto는 유료 공급자를 고르지 않는다


def test_openrouter_custom_model_pins_the_vendor_as_provider(tmp_path):
    settings = settings_from(tmp_path, "LLM_PROVIDER=openrouter\nLLM_MODEL=vendor/model:free\n")
    (model,) = settings.models
    assert (model.provider, model.api, model.seed, model.price) == (
        "vendor",
        OPENROUTER,
        False,
        FREE,
    )


# ---- 범위를 벗어난 값은 이유와 함께 거절 ----


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        ("MAX_RETRY_COUNT=0\n", "MAX_RETRY_COUNT"),
        ("MAX_RETRY_COUNT=4\n", "MAX_RETRY_COUNT"),
        ("MAX_RETRY_COUNT=three\n", "MAX_RETRY_COUNT는 정수"),
        ("MAX_COST_USD=0\n", "MAX_COST_USD"),
        ("MAX_COST_USD=-1\n", "MAX_COST_USD"),
        ("MAX_COST_USD=nan\n", "MAX_COST_USD"),
        ("MAX_COST_USD=inf\n", "MAX_COST_USD"),
        ("MAX_COST_USD=1001\n", "MAX_COST_USD"),
        ("MAX_COST_USD=cheap\n", "MAX_COST_USD는 수"),
        ("LLM_PROVIDER=gemini\n", "LLM_PROVIDER"),
        ("LLM_MODEL=some-model\n", "LLM_PROVIDER도 정해야"),
        ("LLM_PROVIDER=openai\nLLM_MODEL=gpt-unknown\n", "가격을 몰라"),
        ("LLM_PROVIDER=openrouter\nLLM_MODEL=v/m\n", "가격을 몰라"),  # :free가 아니면 유료다
        (
            "LLM_PROVIDER=openai\nLLM_MODEL=gpt-x\nLLM_PRICE_INPUT_PER_MTOK=1\n",
            "LLM_PRICE_OUTPUT_PER_MTOK",
        ),
        (
            "LLM_PROVIDER=openai\nLLM_MODEL=gpt-x\n"
            "LLM_PRICE_INPUT_PER_MTOK=-1\nLLM_PRICE_OUTPUT_PER_MTOK=1\n",
            "가격",
        ),
    ],
)
def test_out_of_range_values_are_rejected_with_a_reason(tmp_path, text, reason):
    with pytest.raises(ValueError, match=reason):
        settings_from(tmp_path, text)


def test_price_from_settings_makes_an_unknown_paid_model_usable(tmp_path):
    text = (
        "LLM_PROVIDER=openai\nLLM_MODEL=gpt-x\n"
        "LLM_PRICE_INPUT_PER_MTOK=2\nLLM_PRICE_OUTPUT_PER_MTOK=8\n"
    )
    (model,) = settings_from(tmp_path, text).models
    assert model.price == Price(2.0, 8.0)


def test_settings_object_rejects_bad_values_too():
    for fields in (
        {"max_retry_count": True},
        {"max_retry_count": 0},
        {"max_cost_usd": True},
        {"max_cost_usd": 0.0},
        {"api": "other"},
        {"models": (ModelChoice("paid/model", "x", price=None),)},
    ):
        with pytest.raises(ValueError):
            LlmSettings(**fields)


# ---- 명령행 인자는 진입점에서만 설정으로 바뀐다 ----


class Args:
    llm_api = "auto"
    no_llm = False


def test_auto_cli_value_follows_the_env_provider_and_explicit_value_wins(tmp_path):
    (tmp_path / ".env").write_text("LLM_PROVIDER=openrouter\n", encoding="utf-8")
    assert LlmSettings.from_args(Args(), tmp_path).api == "openrouter"
    args = Args()
    args.llm_api = "nvidia"
    assert LlmSettings.from_args(args, tmp_path).api == "nvidia"


def test_only_entry_points_turn_arguments_into_settings():
    allowed = {"checker/__main__.py", "patcher/__main__.py"}
    found = set()
    for path in AI.rglob("*.py"):
        relative = path.relative_to(AI).as_posix()
        if relative.startswith((".venv/", "tests/")) or relative == "llm/client.py":
            continue
        if re.search(r"\bfrom_args\(", path.read_text(encoding="utf-8")):
            found.add(relative)
    assert found <= allowed, f"진입점이 아닌 곳에서 인자를 설정으로 바꾼다: {found - allowed}"


# ---- 비용 한도 ----

PAID = ModelChoice("gpt-test", "OpenAI", seed=True, api=OPENAI, price=Price(1.0, 10.0))


def reply(prompt=1000, completion=100, model="gpt-test"):
    return httpx.Response(
        200,
        json={
            "model": model,
            "choices": [{"message": {"content": '{"ok": true}'}}],
            "usage": {"prompt_tokens": prompt, "completion_tokens": completion},
        },
    )


def paid_client(tmp_path, responses, limit, models=(PAID,), daily=10):
    seen = []
    replies = iter(responses)

    def handler(request):
        seen.append(request)
        return next(replies)

    budgets = {
        api: Budget(tmp_path / f"usage-{api}.json", daily, "2026-12-08", api)
        for api in {m.api.name for m in models}
    }
    client = LlmClient(
        dict.fromkeys(budgets, "testkey-paid"),
        httpx.Client(transport=httpx.MockTransport(handler)),
        budgets,
        models=models,
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
        max_cost_usd=limit,
    )
    return client, seen


def test_cost_is_added_up_from_tokens_and_prices(tmp_path):
    client, _ = paid_client(tmp_path, [reply(1000, 100), reply(2000, 0)], limit=1.0)
    client.complete_json(MESSAGES, "check", SCHEMA)
    client.complete_json(MESSAGES, "check", SCHEMA)
    # (1000*1 + 100*10) / 1e6 + 2000 * 1 / 1e6
    assert client.usage.cost_usd == pytest.approx(0.004)
    report = client.usage.as_dict(client.budgets)
    assert report["estimated_cost_usd"] == pytest.approx(0.004)
    assert report["max_cost_usd"] == 1.0 and report["cost_limit_reached"] is False
    assert report["providers"] == {"openai": 2} and report["models"] == {"gpt-test": 2}
    assert report["requests"] == 2 and report["prompt_tokens"] == 3000


def test_reaching_the_cost_limit_stops_the_remaining_calls(tmp_path):
    backup = ModelChoice("backup:free", "x", api=OPENROUTER, price=FREE)
    client, seen = paid_client(tmp_path, [reply(1000, 1000)], limit=0.0105, models=(PAID, backup))
    client.keys["openrouter"] = "testkey-or"
    client.budgets["openrouter"] = Budget(tmp_path / "u.json", 10, "2026-12-08", "OpenRouter")
    client.complete_json(MESSAGES, "check", SCHEMA, max_tokens=1000)  # 0.011을 써 한도에 닿는다
    assert client.usage.cost_limit_reached
    with pytest.raises(CostLimitReached, match="비용 한도"):
        client.complete_json(MESSAGES, "check", SCHEMA, max_tokens=10)
    assert len(seen) == 1  # 예비(무료) 모델도 부르지 않았다
    assert client.usage.as_dict()["cost_limit_reached"] is True
    assert isinstance(CostLimitReached("x"), BudgetExhausted)  # 부른 쪽이 한도 소진처럼 처리한다


def test_a_call_that_could_exceed_the_limit_is_not_sent(tmp_path):
    client, seen = paid_client(tmp_path, [reply()], limit=0.05)
    # max_tokens 24,000 × $10/백만 = $0.24 > $0.05
    with pytest.raises(CostLimitReached, match="넘을 수 있어"):
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert (
        seen == [] and client.budgets["openai"].used == 0
    )  # 보내지 않았으니 요청 수도 세지 않는다
    assert client.usage.requests == 0 and client.usage.cost_limit_reached
    answer = paid_client(tmp_path, [reply()], limit=0.05)[0].complete_json(
        MESSAGES, "check", SCHEMA, max_tokens=1000
    )
    assert answer.data == {"ok": True}


def test_free_models_cost_nothing_and_are_stopped_by_daily_requests(tmp_path):
    free = ModelChoice("free/model:free", "x", api=OPENROUTER, price=FREE)
    client, seen = paid_client(
        tmp_path, [reply(5000, 5000)] * 2, limit=0.01, models=(free,), daily=2
    )
    client.complete_json(MESSAGES, "check", SCHEMA)
    client.complete_json(MESSAGES, "check", SCHEMA)
    assert client.usage.cost_usd == 0 and not client.usage.cost_limit_reached
    with pytest.raises(BudgetExhausted, match="요청 한도") as raised:
        client.complete_json(MESSAGES, "check", SCHEMA)
    assert not isinstance(raised.value, CostLimitReached) and len(seen) == 2


def test_built_clients_carry_the_limit_and_price_known_models(tmp_path):
    settings = LlmSettings(openai_key="testkey-openai", api="openai", max_cost_usd=0.25)
    client, why = build_llm_client(settings, tmp_path, httpx.Client())
    assert why == "" and client.max_cost_usd == 0.25 and client.models == (GPT_4O_MINI,)
    assert client.usage.as_dict()["max_cost_usd"] == 0.25
    missing, why = build_llm_client(LlmSettings(api="openai"), tmp_path, httpx.Client())
    assert missing is None and "OPENAI_API_KEY" in why
    client.close()


def test_existing_free_defaults_have_free_prices():
    assert all(m.price == FREE for m in (NEMOTRON, ERNIE, NEMOTRON_NVIDIA))
    assert not GPT_4O_MINI.price.free


def test_documented_settings_exist_in_readme_and_env_example():
    readme = (AI / "README.md").read_text(encoding="utf-8")
    example = (AI.parent / ".env.example").read_text(encoding="utf-8")
    for name in SETTING_NAMES:
        assert name in readme, f"ai/README.md의 런타임 설정에 {name}이 없다"
        assert name in example, f".env.example에 {name}이 없다"


def test_openai_request_clamps_max_tokens_to_the_model_limit(tmp_path):
    client, seen = paid_client(tmp_path, [reply()], limit=5.0, models=(GPT_4O_MINI,))
    client.complete_json(MESSAGES, "check", SCHEMA)  # 기본 max_tokens는 24,000
    assert json.loads(seen[0].content)["max_tokens"] == 16_384


def test_price_override_applies_to_the_default_openai_model_and_half_prices_are_rejected(
    tmp_path,
):
    text = "LLM_PROVIDER=openai\nLLM_PRICE_INPUT_PER_MTOK=5\nLLM_PRICE_OUTPUT_PER_MTOK=15\n"
    (model,) = settings_from(tmp_path, text).models
    assert (model.id, model.price) == ("gpt-4o-mini", Price(5.0, 15.0))
    with pytest.raises(ValueError, match="LLM_PRICE_OUTPUT_PER_MTOK"):
        settings_from(tmp_path, "LLM_PROVIDER=openai\nLLM_PRICE_INPUT_PER_MTOK=5\n")


def test_cli_attempts_override_the_setting_and_stay_in_range():
    from patcher.__main__ import _attempts, build_parser  # noqa: PLC0415

    parser = build_parser()
    settings = LlmSettings(max_retry_count=2)
    assert _attempts(parser.parse_args(["propose", "--scenario", "S3"]), settings) == 2
    args = parser.parse_args(["propose", "--scenario", "S3", "--max-attempts", "1"])
    assert _attempts(args, settings) == 1
    for bad in ("0", "4"):
        with pytest.raises(SystemExit):
            parser.parse_args(["propose", "--scenario", "S3", "--max-attempts", bad])
