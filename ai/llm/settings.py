"""LLM API·모델 정의와 환경변수·CLI 기반 런타임 설정."""

from __future__ import annotations

import argparse
import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from llm.env import env_float, env_int, load_env
from llm.nvidia_scheduler import (
    DEFAULT_CONCURRENCY,
    DEFAULT_REQUESTS_PER_MINUTE,
    MAX_CONCURRENCY,
    MAX_REQUESTS_PER_MINUTE,
    NvidiaCredential,
    default_concurrency,
    load_nvidia_credentials,
)
from llm.pricing import FREE, Price, price_for


@dataclass(frozen=True)
class Api:
    name: str  # 요청 수 기록·보고서에 쓰는 이름
    label: str  # 사람이 읽는 이름
    url: str  # chat completions 주소
    key_name: str  # 키를 담는 환경 변수·.env 이름
    daily_limit: int  # 점검기 자체의 기본 하루 요청 한도
    usage_file: str  # data/snapshots/_llm/ 아래의 하루 요청 수 파일
    status_url: str | None = None  # 202(처리 중)일 때 답을 물을 주소


OPENROUTER = Api(
    "openrouter",
    "OpenRouter",
    "https://openrouter.ai/api/v1/chat/completions",
    "OPENROUTER_API_KEY",
    40,  # 무료 한도(하루 50회)에서 손으로 시험할 몫을 남긴다
    "usage.json",
)
NVIDIA = Api(
    "nvidia",
    "NVIDIA",
    "https://integrate.api.nvidia.com/v1/chat/completions",
    "NVIDIA_API_KEY",
    300,  # 하루 한도는 없지만 코드 오류로 요청이 끝없이 늘지 않게(평가 한 번에 약 15회)
    "usage-nvidia.json",
    status_url="https://integrate.api.nvidia.com/v1/status/{id}",
)
# OpenAI는 `LLM_PROVIDER=openai`로 고를 때만 부른다(유료라 비용 한도가 막는다). auto에는 안 낀다.
OPENAI = Api(
    "openai",
    "OpenAI",
    "https://api.openai.com/v1/chat/completions",
    "OPENAI_API_KEY",
    200,  # 유료라 비용 한도(MAX_COST_USD)가 먼저 막지만, 코드 오류로 요청이 늘지 않게 둔다
    "usage-openai.json",
)
APIS = (NVIDIA, OPENROUTER, OPENAI)
AUTO_APIS = (NVIDIA, OPENROUTER)
PROVIDERS = tuple(api.name for api in APIS)
DEFAULT_MAX_COST_USD = 1.0  # 실행당 비용 한도
MAX_MAX_COST_USD = 1000.0


@dataclass(frozen=True)
class ModelChoice:
    id: str
    provider: str  # OpenRouter 제공자 태그(무료 모델은 제공자가 하나다). NVIDIA는 표시용
    seed: bool = False  # seed를 받는가(OpenRouter는 require_parameters라 맞춰야 한다)
    api: Api = OPENROUTER
    price: Price | None = FREE  # 100만 토큰당 가격. None이면 모른다(유료 모델은 거절 대상)
    max_output_tokens: int | None = None  # 모델의 출력 토큰 상한(요청의 max_tokens를 여기에 맞춘다)


# 2026-12-02 OpenRouter 모델 목록 기준(둘 다 무료, response_format·structured_outputs 지원).
# 둘 다 추론 모델이라 추론 토큰이 max_tokens에 들어간다. 2026-12-02 실측: 바뀐 구간 13곳에
# 출력 11,250토큰(대부분 추론), 107초. 그래서 넉넉히 잡고, 구간이 많으면 triage에서 나눠 부른다.
NEMOTRON = ModelChoice("nvidia/nemotron-3.5-super-vl:free", "nvidia", seed=True)
# 예비 모델. 다른 회사(Meta)의 모델·서버라 NVIDIA와 함께 멈출 일이 적다. 실제 보관본 평가
# (2026-12-11, evaluation/README.md)에서 규정 변경 8곳을 모두 사람에게 보냈다. seed는 받지 않는다.
MUSE_EMBER = ModelChoice("meta/muse-ember-1.1:free", "meta")
# 2026-12-11까지의 예비 모델. 무료 제공이 끝나 부를 수 없고(HTTP 404), 저장된 평가 답을 다시 채점할
# 때만 쓴다
ERNIE = ModelChoice("baidu/ernie-5.5-flash-preview:free", "baidu")
# 같은 Nemotron 3.5 Super를 NVIDIA에서 직접 부른다(2026-12-03 NVIDIA 모델 목록 기준).
# response_format(json_schema)·seed를 받고, 추론은 기본값(reasoning_effort high)이다.
NEMOTRON_NVIDIA = ModelChoice(
    "nvidia/nemotron-3.5-super-vl-120b-a12b", "NVIDIA", seed=True, api=NVIDIA
)
GPT_4O_MINI = ModelChoice(
    "gpt-4o-mini",
    "OpenAI",
    seed=True,
    api=OPENAI,
    price=price_for("openai", "gpt-4o-mini"),
    max_output_tokens=16_384,
)
KNOWN_MODELS = (NEMOTRON, MUSE_EMBER, ERNIE, NEMOTRON_NVIDIA, GPT_4O_MINI)
PRIMARY, BACKUP = NEMOTRON, MUSE_EMBER
DEFAULT_MODELS = (PRIMARY, BACKUP)


def choose_models(api: str, keys: dict[str, str]) -> tuple[ModelChoice, ...]:
    """부를 모델 순서. 키가 없는 API의 모델은 뺀다.

    auto는 NVIDIA 키가 있으면 NVIDIA의 Nemotron, 없으면 OpenRouter의 Nemotron이 주 모델이다.
    예비 모델은 어느 쪽이든 OpenRouter의 Muse Ember다(다른 회사의 모델·서버라 함께 멈출 일이 적다).
    """
    if api not in ("auto", *PROVIDERS):
        raise ValueError(f"알 수 없는 LLM API: {api}")
    if api == OPENAI.name:
        return (GPT_4O_MINI,) if OPENAI.name in keys else ()
    use_nvidia = api == NVIDIA.name or (api == "auto" and NVIDIA.name in keys)
    order = (NEMOTRON_NVIDIA if use_nvidia else NEMOTRON, BACKUP)
    return tuple(model for model in order if model.api.name in keys)


def _price_override(env: Mapping[str, str]) -> Price | None:
    names = ("LLM_PRICE_INPUT_PER_MTOK", "LLM_PRICE_OUTPUT_PER_MTOK")
    given = [env_float(env, name) for name in names]
    if given == [None, None]:
        return None
    missing = [name for name, value in zip(names, given, strict=True) if value is None]
    if missing:
        raise ValueError(f"가격은 입력·출력을 함께 줘야 한다. 빠진 값: {', '.join(missing)}")
    return Price(given[0], given[1])


def custom_model(api: str, model: str, price: Price | None) -> ModelChoice:
    """`LLM_MODEL`로 고른 모델. 알려진 모델이면 그 정의를 쓴다.

    OpenRouter는 모델 id 앞부분(`vendor/model`의 vendor)을 제공자로 고정한다(다른 제공자로 넘어가지
    않게 한다). 제공자 이름이 다르면 OpenRouter가 요청을 거절하므로 그 모델은 쓸 수 없다.
    """
    wanted = next(a for a in APIS if a.name == api)
    known = next((m for m in KNOWN_MODELS if m.id == model and m.api == wanted), None)
    if known is not None and price is None:
        return known
    seed = wanted != OPENROUTER
    provider = model.split("/", 1)[0] if wanted == OPENROUTER else wanted.label
    return ModelChoice(model, provider, seed=seed, api=wanted, price=price_for(api, model, price))


def _check_count(value: object, high: int, label: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= high:
        raise ValueError(f"{label}는 1..{high} 정수여야 한다: {value!r}")


@dataclass(frozen=True)
class LlmSettings:
    """LLM 런타임 구성 설정(점검기·패치 하네스·평가 실행기가 함께 쓴다).

    키, 공급자(`api`), 모델 순서, API별 하루 한도, NVIDIA 분당 요청 수, 동시성 슬롯 수, 키 대기
    상한, 코드 수정 시도 횟수, 실행당 비용 한도를 담는다. 환경 변수와 `.env`는 `from_env`·
    `from_repo`·`from_args`에서만 읽고, 명령행 인자를 설정으로 바꾸는 `from_args`는 진입점
    (`__main__`)에서만 부른다.
    """

    enabled: bool = True
    api: str = "auto"
    daily_limits: dict[str, int] = field(
        default_factory=lambda: {api.name: api.daily_limit for api in APIS}
    )
    models: tuple[ModelChoice, ...] | None = None
    nvidia_keys: tuple[NvidiaCredential, ...] = ()
    openrouter_key: str | None = field(default=None, repr=False)
    openai_key: str | None = field(default=None, repr=False)
    nvidia_requests_per_minute: int = DEFAULT_REQUESTS_PER_MINUTE
    concurrency: int = DEFAULT_CONCURRENCY
    key_wait_s: float = 120.0
    slot_wait_s: float = 120.0
    # 재시도 수: 일시적 오류(네트워크·5xx·lease 상실)와 키 풀의 429 재시도가 함께 쓴다
    retries: int = 2
    # 실행당 비용 한도(`MAX_COST_USD`, 미국 달러). 클라이언트 하나가 한 실행의 비용을 센다
    max_cost_usd: float = DEFAULT_MAX_COST_USD

    def __post_init__(self) -> None:
        if self.api != "auto" and self.api not in PROVIDERS:
            raise ValueError(
                f"LLM 공급자(LLM_PROVIDER)는 {', '.join(PROVIDERS)} 중 하나여야 한다: {self.api!r}"
            )
        cost = self.max_cost_usd
        if (
            isinstance(cost, bool)
            or not isinstance(cost, (int, float))
            or not math.isfinite(cost)
            or not 0 < cost <= MAX_MAX_COST_USD
        ):
            raise ValueError(
                f"실행당 비용 한도(MAX_COST_USD)는 0보다 크고 {MAX_MAX_COST_USD:g} 이하의 "
                f"수여야 한다: {cost!r}"
            )
        for model in self.models or ():
            if model.price is None:
                raise ValueError(
                    f"{model.id}의 가격을 몰라 비용 한도를 지킬 수 없다. "
                    "LLM_PRICE_INPUT_PER_MTOK와 LLM_PRICE_OUTPUT_PER_MTOK로 100만 토큰당 "
                    "가격(달러)을 줘야 한다"
                )
        _check_count(
            self.nvidia_requests_per_minute,
            MAX_REQUESTS_PER_MINUTE,
            "NVIDIA 분당 요청 수(NVIDIA_REQUESTS_PER_MINUTE)",
        )
        _check_count(
            self.concurrency, MAX_CONCURRENCY, "AI 호출 동시성 슬롯 수(AI_CALL_CONCURRENCY)"
        )
        if not self.key_wait_s > 0:
            raise ValueError(f"키 대기 상한은 0보다 커야 한다: {self.key_wait_s!r}")
        if not self.slot_wait_s > 0:
            raise ValueError(f"슬롯 대기 상한은 0보다 커야 한다: {self.slot_wait_s!r}")
        if isinstance(self.retries, bool) or not isinstance(self.retries, int) or self.retries < 0:
            raise ValueError(f"재시도 수는 0 이상의 정수여야 한다: {self.retries!r}")
        for name, limit in self.daily_limits.items():
            if limit < 0:
                raise ValueError(f"{name} 하루 한도는 0 이상이어야 한다: {limit!r}")

    @property
    def keys(self) -> dict[str, str]:
        """API 이름 → 대표 키(키가 있는 API만)."""
        keys: dict[str, str] = {}
        if self.nvidia_keys:
            keys[NVIDIA.name] = self.nvidia_keys[0].api_key
        if self.openrouter_key:
            keys[OPENROUTER.name] = self.openrouter_key
        if self.openai_key:
            keys[OPENAI.name] = self.openai_key
        return keys

    @classmethod
    def from_env(cls, env: Mapping[str, str], **fields) -> LlmSettings:
        """환경 값 사전(`.env` + 환경 변수)에서 키와 한도를 읽는다. `fields`가 우선한다."""
        nvidia_keys = tuple(load_nvidia_credentials(env))
        read = {
            "nvidia_keys": nvidia_keys,
            "openrouter_key": env.get(OPENROUTER.key_name, "").strip() or None,
            "openai_key": env.get(OPENAI.key_name, "").strip() or None,
            "nvidia_requests_per_minute": env_int(
                env, "NVIDIA_REQUESTS_PER_MINUTE", DEFAULT_REQUESTS_PER_MINUTE
            ),
            # 설정이 없으면 키 수 - 1(키 하나는 비상용)
            "concurrency": env_int(
                env, "AI_CALL_CONCURRENCY", default_concurrency(len(nvidia_keys))
            ),
        }
        provider = env.get("LLM_PROVIDER", "").strip().lower()
        if provider:
            read["api"] = provider
        max_cost = env_float(env, "MAX_COST_USD")
        if max_cost is not None:
            read["max_cost_usd"] = max_cost
        merged = {**read, **fields}
        model = env.get("LLM_MODEL", "").strip()
        override = _price_override(env)  # 반쪽만 줘도 모델과 상관없이 거절한다
        if override is not None and not model and merged.get("api") == OPENAI.name:
            model = GPT_4O_MINI.id  # 가격만 바꿀 때: 기본 모델에 그 가격을 쓴다
        if model and "models" not in fields:
            if merged.get("api", "auto") == "auto":
                raise ValueError(
                    f"LLM_MODEL({model})을 쓰려면 LLM_PROVIDER도 정해야 한다"
                    f"({', '.join(PROVIDERS)})"
                )
            merged["models"] = (custom_model(merged["api"], model, override),)
        return cls(**merged)

    @classmethod
    def from_repo(cls, repo_root: Path, **fields) -> LlmSettings:
        """저장소 루트 `.env`와 환경 변수에서 읽는다(환경 변수가 이긴다)."""
        return cls.from_env(load_env(repo_root), **fields)

    @classmethod
    def from_args(cls, args, repo_root: Path) -> LlmSettings:
        """명령행 인자 → 설정. 진입점(`__main__`)에서만 부른다. 인자가 `.env`보다 우선한다."""
        fields: dict = {
            "enabled": not getattr(args, "no_llm", False),
            "daily_limits": {
                api.name: getattr(args, f"{api.name}_daily_limit", api.daily_limit) for api in APIS
            },
        }
        chosen = getattr(args, "llm_api", "auto")
        if chosen != "auto":  # auto면 `.env`의 LLM_PROVIDER를 따른다
            fields["api"] = chosen
        return cls.from_repo(repo_root, **fields)


def add_llm_args(
    parser: argparse.ArgumentParser,
    *,
    no_llm_help: str = "LLM 단계를 건너뛴다",
) -> None:
    """`checker`·`patcher` CLI에 공통 LLM 옵션을 등록한다."""
    parser.add_argument("--no-llm", action="store_true", help=no_llm_help)
    parser.add_argument(
        "--llm-api",
        choices=("auto", *PROVIDERS),
        default="auto",
        help="주 모델을 부를 곳(auto: LLM_PROVIDER, 없으면 NVIDIA 키가 있을 때 NVIDIA). "
        "예비 모델은 OpenRouter의 Muse Ember(openai는 예비 없음)",
    )
    for api in APIS:
        parser.add_argument(
            f"--{api.name}-daily-limit",
            type=int,
            default=api.daily_limit,
            help=f"{api.label} 하루 요청 한도(기본 {api.daily_limit}, 실패한 요청도 센다)",
        )


def _no_key(api: Api) -> str:
    return f"{api.label} 키가 없어 LLM 단계를 건너뜀(저장소 루트 .env의 {api.key_name})"
