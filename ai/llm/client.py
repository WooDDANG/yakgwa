"""LLM 호출: NVIDIA API 카탈로그(build.nvidia.com)와 OpenRouter의 무료 모델.

- 모델과 제공자를 고정한다. OpenRouter에서는 allow_fallbacks=false, require_parameters=true로
  다른 제공자로 넘어가지 않는다. 주 모델이 실패할 때만 코드에서 예비 모델을 부른다.
- API마다 하루 요청 수를 파일에 기록해 한도를 넘지 않는다(실패한 요청도 센다).
  OpenRouter 무료는 크레딧 없이 하루 50회·분당 20회다. NVIDIA 체험판은 하루 한도 없이
  분당 약 40회(모델과 혼잡도에 따라 다르고 공개하지 않음)라, 코드가 잘못 돌아도 요청이
  끝없이 늘지 않게 자체 한도를 둔다.
- NVIDIA는 답이 늦으면 202(처리 중)와 요청 id를 준다. 그때는 답이 나올 때까지 상태 주소를
  묻는다.
- 같은 요청은 응답 캐시에서 읽어 다시 부르지 않는다(시험·재실행 비용 0).
- 응답의 usage(토큰 수)를 기록한다.

무료 모델 제공자는 요청 내용을 기록할 수 있으므로 공개된 규정 글만 보낸다. NVIDIA 체험판 약관은
내부 시험·평가 용도만 허용한다(서비스 운영에는 유료 구독이 필요하다).
API 키는 환경 변수나 저장소 루트의 .env(NVIDIA_API_KEY, OPENROUTER_API_KEY)에서 읽고, 출력하지
않는다.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import time
from collections import Counter
from collections.abc import Callable, Mapping
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import httpx

from llm.env import load_env
from llm.nvidia_scheduler import (
    DEFAULT_CONCURRENCY,
    DEFAULT_REQUESTS_PER_MINUTE,
    KEY_STATUSES,
    MAX_CONCURRENCY,
    MAX_REQUESTS_PER_MINUTE,
    AiCallPermit,
    AiCallScheduler,
    KeyPoolGaveUp,
    KeyRejected,
    Lease,
    LeaseLostError,
    NvidiaCredential,
    NvidiaKeyPool,
    NvidiaReservation,
    SchedulerError,
    default_concurrency,
    load_nvidia_credentials,
    scheduler_db_path,
)
from llm.pricing import FREE, Price, price_for

APP_TITLE = "yakgwa-change-checker"
RETRYABLE = {408, 429, 500, 502, 503, 504}
REQUEST_ID = re.compile(r"[0-9a-fA-F-]{36}")  # NVIDIA의 202 응답에 오는 요청 id(UUID)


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
DEFAULT_MAX_RETRY_COUNT = 3  # 코드 수정 시도 횟수(계획서: 재시도 2~3회)
MAX_MAX_RETRY_COUNT = 3  # 요청 계약(patch-request의 max_attempts)과 같은 상한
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
KNOWN_MODELS = (NEMOTRON, ERNIE, NEMOTRON_NVIDIA, GPT_4O_MINI)
# 2026-12-02 평가의 구성(OpenRouter만)
PRIMARY, BACKUP = NEMOTRON, ERNIE
DEFAULT_MODELS = (PRIMARY, BACKUP)


def choose_models(api: str, keys: dict[str, str]) -> tuple[ModelChoice, ...]:
    """부를 모델 순서. 키가 없는 API의 모델은 뺀다.

    auto는 NVIDIA 키가 있으면 NVIDIA의 Nemotron, 없으면 OpenRouter의 Nemotron이 주 모델이다.
    예비 모델은 어느 쪽이든 OpenRouter의 ERNIE다(다른 회사의 모델·서버라 함께 멈출 일이 적다).
    """
    if api not in ("auto", *PROVIDERS):
        raise ValueError(f"알 수 없는 LLM API: {api}")
    if api == OPENAI.name:
        return (GPT_4O_MINI,) if OPENAI.name in keys else ()
    use_nvidia = api == NVIDIA.name or (api == "auto" and NVIDIA.name in keys)
    order = (NEMOTRON_NVIDIA if use_nvidia else NEMOTRON, ERNIE)
    return tuple(model for model in order if model.api.name in keys)


class LlmError(Exception):
    """LLM 단계를 이번에는 쓸 수 없음(키 오류, 한도, 모든 모델 실패 등)."""


class BudgetExhausted(LlmError):
    pass


class CostLimitReached(BudgetExhausted):
    """실행당 비용 한도(MAX_COST_USD)에 닿았다. 남은 모델 호출은 하지 않고 사람 확인으로 넘긴다."""


class LlmCutOff(LlmError):
    """답이 max_tokens에서 잘렸다(추론이 길었음). 묶음을 나눠 다시 부르면 답을 받을 수 있다."""


def _int_setting(env: Mapping[str, str], name: str, default: int) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name}는 정수여야 한다: {raw!r}") from exc


def _float_setting(env: Mapping[str, str], name: str) -> float | None:
    raw = env.get(name, "").strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError as exc:
        raise ValueError(f"{name}는 수여야 한다: {raw!r}") from exc


def _price_override(env: Mapping[str, str]) -> Price | None:
    names = ("LLM_PRICE_INPUT_PER_MTOK", "LLM_PRICE_OUTPUT_PER_MTOK")
    given = [_float_setting(env, name) for name in names]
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
    # OpenRouter만 부르는 요청에도 프로세스 간 FIFO 동시성 슬롯을 쓸지(기본: 쓴다)
    openrouter_fifo: bool = True
    # 코드 수정 시도 횟수(`MAX_RETRY_COUNT`). 패치 하네스가 쓴다(`retries`와 다르다)
    max_retry_count: int = DEFAULT_MAX_RETRY_COUNT
    # 실행당 비용 한도(`MAX_COST_USD`, 미국 달러). 클라이언트 하나가 한 실행의 비용을 센다
    max_cost_usd: float = DEFAULT_MAX_COST_USD

    def __post_init__(self) -> None:
        if self.api != "auto" and self.api not in PROVIDERS:
            raise ValueError(
                f"LLM 공급자(LLM_PROVIDER)는 {', '.join(PROVIDERS)} 중 하나여야 한다: {self.api!r}"
            )
        _check_count(
            self.max_retry_count, MAX_MAX_RETRY_COUNT, "코드 수정 시도 횟수(MAX_RETRY_COUNT)"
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
            "max_retry_count": _int_setting(env, "MAX_RETRY_COUNT", DEFAULT_MAX_RETRY_COUNT),
            "nvidia_requests_per_minute": _int_setting(
                env, "NVIDIA_REQUESTS_PER_MINUTE", DEFAULT_REQUESTS_PER_MINUTE
            ),
            # 설정이 없으면 키 수 - 1(키 하나는 비상용)
            "concurrency": _int_setting(
                env, "AI_CALL_CONCURRENCY", default_concurrency(len(nvidia_keys))
            ),
        }
        provider = env.get("LLM_PROVIDER", "").strip().lower()
        if provider:
            read["api"] = provider
        max_cost = _float_setting(env, "MAX_COST_USD")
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
        "예비 모델은 OpenRouter의 ERNIE(openai는 예비 없음)",
    )
    for api in APIS:
        parser.add_argument(
            f"--{api.name}-daily-limit",
            type=int,
            default=api.daily_limit,
            help=f"{api.label} 하루 요청 한도(기본 {api.daily_limit}, 실패한 요청도 센다)",
        )


def build_llm_client(
    settings: LlmSettings,
    state_dir: Path,
    http: httpx.Client,
    *,
    cache: ResponseCache | None = None,
    now_ms: Callable[[], int] | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[LlmClient | None, str]:
    """설정 객체만 보고 예산·NVIDIA 키 풀·동시성 스케줄러를 조립한다.

    응답 캐시는 기본으로 끄고, `cache`를 줘야 켠다(점검기·패처·평가는 주지 않는다).
    예산은 `state_dir` 아래에 두지만, 키 풀·스케줄러 DB는 `state_dir`과 무관하게
    공용 경로(`scheduler_db_path()`)를 써서 모든 프로세스가 같은 한도를 나눈다.
    `now_ms`·`sleep`은 시계를 바꿔 끼울 때(시험)만 준다.
    """
    if not settings.enabled:
        return None, "--no-llm으로 LLM 단계를 건너뜀"
    keys = settings.keys
    if settings.models is not None:
        if not settings.models:
            return None, "선택된 LLM 모델이 없어 LLM 단계를 건너뜀"
        missing = [m.api for m in settings.models if m.api.name not in keys]
        if missing:
            return None, _no_key(missing[0])
        models = settings.models
    else:
        wanted = next((api for api in APIS if api.name == settings.api), None)
        if wanted is not None and wanted.name not in keys:
            return None, _no_key(wanted)
        models = choose_models(settings.api, keys)
        if not models:
            names = "나 ".join(api.key_name for api in AUTO_APIS)
            return None, f"LLM 키가 없어 LLM 단계를 건너뜀(저장소 루트 .env의 {names})"
    budgets = {
        m.api.name: make_budget(state_dir, m.api, settings.daily_limits.get(m.api.name))
        for m in models
    }
    clock = {} if now_ms is None else {"now_ms": now_ms, "monotonic": lambda: now_ms() / 1000.0}
    db = scheduler_db_path()
    uses_nvidia = any(m.api == NVIDIA for m in models)
    nvidia_pool = (
        NvidiaKeyPool(
            db,
            settings.nvidia_keys,
            requests_per_minute=settings.nvidia_requests_per_minute,
            rate_limit_retries=settings.retries,
            **clock,
        )
        if uses_nvidia
        else None
    )
    scheduled = {NVIDIA.name} | ({OPENROUTER.name} if settings.openrouter_fifo else set())
    scheduled &= {m.api.name for m in models}
    scheduler = (
        AiCallScheduler(db, limit=settings.concurrency, sleep=sleep, **clock) if scheduled else None
    )
    client = LlmClient(
        keys,
        http,
        budgets,
        cache,
        models=models,
        retries=settings.retries,
        sleep=sleep,
        clock=time.monotonic if now_ms is None else lambda: now_ms() / 1000.0,
        nvidia_pool=nvidia_pool,
        scheduler=scheduler,
        scheduled_apis=frozenset(scheduled),
        max_pool_wait_s=settings.key_wait_s,
        max_slot_wait_s=settings.slot_wait_s,
        max_cost_usd=settings.max_cost_usd,
    )
    return client, ""


def _no_key(api: Api) -> str:
    return f"{api.label} 키가 없어 LLM 단계를 건너뜀(저장소 루트 .env의 {api.key_name})"


def today_utc() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%d")


class Budget:
    """하루 요청 수를 파일에 남긴다: {"2026-12-02": {"requests": 3}}. API마다 파일이 따로다."""

    def __init__(
        self, path: Path, daily_limit: int, today: str | None = None, label: str = "LLM"
    ) -> None:
        self.path = path
        self.daily_limit = daily_limit
        self.today = today or today_utc()
        self.label = label
        self.data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    @property
    def used(self) -> int:
        return self.data.get(self.today, {}).get("requests", 0)

    def remaining(self) -> int:
        return max(0, self.daily_limit - self.used)

    def spend(self) -> None:
        if self.remaining() <= 0:
            raise BudgetExhausted(f"오늘 {self.label} 요청 한도({self.daily_limit}회)를 다 썼다")
        self.data.setdefault(self.today, {})["requests"] = self.used + 1
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=1, sort_keys=True), encoding="utf-8")


def make_budget(folder: Path, api: Api, daily_limit: int | None = None) -> Budget:
    """API의 하루 요청 수 파일과 한도(주지 않으면 API의 기본 한도)."""
    limit = api.daily_limit if daily_limit is None else daily_limit
    return Budget(folder / api.usage_file, limit, label=api.label)


class ResponseCache:
    """요청 본문의 해시를 키로 응답을 저장한다. 기본 경로는 쓰지 않고, 직접 줘야 켜진다."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder

    @staticmethod
    def key(payload: dict) -> str:
        canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def get(self, key: str) -> dict | None:
        path = self.folder / f"{key}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def put(self, key: str, value: dict) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / f"{key}.json").write_text(
            json.dumps(value, ensure_ascii=False, indent=1), encoding="utf-8"
        )


@dataclass
class LlmAnswer:
    data: dict  # 모델이 돌려준 JSON
    model: str  # 요청한 모델 id
    served_by: str  # 응답의 모델·제공자(재현용)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0
    cached: bool = False


@dataclass
class LlmUsage:
    requests: int = 0  # 실제 API 요청(실패 포함, 202 뒤에 답을 물은 것은 빼고)
    cached: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    reasoning_tokens: int = 0  # completion_tokens 중 추론에 쓴 토큰(응답에 있을 때)
    models: Counter = field(default_factory=Counter)
    failures: list[str] = field(default_factory=list)
    providers: Counter = field(default_factory=Counter)  # 공급자(API) → 응답 수
    cost_usd: float = 0.0  # 추정 비용(응답의 토큰 수 × 가격표). 무료 모델은 0
    max_cost_usd: float | None = None  # 이 실행의 비용 한도(없으면 None)
    cost_limit_reached: bool = False  # 한도에 닿아 남은 호출을 하지 않았는가

    def as_dict(self, budgets: dict[str, Budget] | None = None) -> dict:
        report = {
            "requests": self.requests,
            "cached": self.cached,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "reasoning_tokens": self.reasoning_tokens,
            "models": dict(self.models),
            "failures": self.failures,
            "providers": dict(self.providers),
            "estimated_cost_usd": round(self.cost_usd, 6),
            "max_cost_usd": self.max_cost_usd,
            "cost_limit_reached": self.cost_limit_reached,
        }
        if budgets:
            report["requests_left_today"] = {name: b.remaining() for name, b in budgets.items()}
        return report


def _json_from_content(content: str) -> dict:
    """모델 답에서 JSON을 꺼낸다(```json 울타리를 붙이는 모델이 있다)."""
    text = content.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("JSON 객체가 아니다")
    return data


class LlmClient:
    def __init__(
        self,
        keys: dict[str, str] | str,
        http: httpx.Client,
        budgets: dict[str, Budget] | Budget,
        cache: ResponseCache | None = None,  # 기본 끔: 같은 요청도 매번 새로 부른다
        models: tuple[ModelChoice, ...] = DEFAULT_MODELS,
        min_interval: float = 3.2,  # OpenRouter 분당 20회 한도 아래로(NVIDIA는 약 40회)
        retries: int = 2,
        backoff: float = 10.0,
        poll_interval: float = 5.0,
        max_polls: int = 120,  # 202 뒤로 최대 10분 기다린다
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
        nvidia_pool: NvidiaKeyPool | None = None,
        scheduler: AiCallScheduler | None = None,
        scheduled_apis: frozenset[str] | None = None,  # 슬롯을 쓰는 API(None이면 모두)
        max_pool_wait_s: float = 120.0,
        max_slot_wait_s: float = 120.0,
        max_cost_usd: float | None = None,  # 실행당 비용 한도(None이면 비용으로는 막지 않는다)
    ) -> None:
        apis = {model.api.name for model in models}
        # 키·한도를 하나만 주면 모델들의 모든 API에 쓴다(시험, API 하나만 쓸 때)
        keys = dict(keys) if isinstance(keys, dict) else dict.fromkeys(apis, keys)
        # 키 풀이 있으면 NVIDIA 키는 요청마다 키 풀이 고른다
        keyed = apis - {NVIDIA.name} if nvidia_pool is not None else apis
        budgets = budgets if isinstance(budgets, dict) else dict.fromkeys(apis, budgets)
        missing = sorted((keyed - keys.keys()) | (apis - budgets.keys()))
        if missing:
            raise ValueError(f"키나 하루 한도가 없는 API: {missing}")
        self.keys = {name: keys[name] for name in keyed}
        self.budgets = {name: budgets[name] for name in sorted(apis)}
        self.http = http
        self.cache = cache
        self.models = models
        self.min_interval = min_interval
        self.retries = retries
        self.backoff = backoff
        self.poll_interval = poll_interval
        self.max_polls = max_polls
        self.sleep = sleep
        self.clock = clock
        self.nvidia_pool = nvidia_pool
        self.scheduler = scheduler
        self.scheduled_apis = scheduled_apis
        self.max_pool_wait_s = max_pool_wait_s
        self.max_slot_wait_s = max_slot_wait_s
        self.max_cost_usd = max_cost_usd
        self.usage = LlmUsage(max_cost_usd=max_cost_usd)
        self.blocked: dict[str, str] = {}  # 키·계정 오류가 난 API → 까닭(이번 실행에서는 안 부름)
        self._last_request: float | None = None

    def close(self) -> None:
        """연결된 NVIDIA 키 풀·스케줄러의 SQLite 리소스를 정리한다."""
        if self.nvidia_pool is not None:
            self.nvidia_pool.close()
        if self.scheduler is not None:
            self.scheduler.close()

    def __enter__(self) -> LlmClient:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def payload(
        self, model: ModelChoice, messages: list[dict], name: str, schema: dict, max_tokens: int
    ) -> dict:
        body = {
            "model": model.id,
            "messages": messages,
            "temperature": 0,
            "max_tokens": min(max_tokens, model.max_output_tokens or max_tokens),
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": name, "strict": True, "schema": schema},
            },
        }
        if model.api == OPENROUTER:  # NVIDIA는 모르는 필드가 있으면 요청을 받지 않는다
            body["provider"] = {
                "order": [model.provider],
                "allow_fallbacks": False,
                "require_parameters": True,
            }
        if model.seed:
            body["seed"] = 7
        return body

    def complete_json(
        self, messages: list[dict], name: str, schema: dict, max_tokens: int = 24_000
    ) -> LlmAnswer:
        """JSON 답을 받는다. 주 모델(재시도) → 예비 모델 순서(캐시는 켰을 때만 맨 앞).

        모두 실패하면 LlmError다. 그중 답이 잘린 모델이 있으면(키 오류가 없을 때) LlmCutOff를
        던져, 부른 쪽이 묶음을 나눠 다시 부를 수 있게 한다. 모든 모델의 API가 오늘 한도를 다
        썼으면 BudgetExhausted다. 키·계정 오류가 난 API는 이번 실행에서 다시 부르지 않는다.
        """
        self._raise_if_cost_limit_reached()
        payloads = [(m, self.payload(m, messages, name, schema, max_tokens)) for m in self.models]
        if self.cache is not None:
            for _model, body in payloads:
                cached = self.cache.get(ResponseCache.key(body))
                if cached is not None:
                    self.usage.cached += 1
                    return LlmAnswer(**cached, cached=True)
        errors: list[str] = []
        spent: list[str] = []  # 한도를 다 쓴 API의 문장
        cut_off = blocked = False
        for model, body in payloads:
            if model.api.name in self.blocked:
                errors.append(f"{model.id}: {self.blocked[model.api.name]}")
                blocked = True
                continue
            try:
                answer = self._call_with_retries(model, body)
            except CostLimitReached:  # 예비 모델도 부르지 않는다
                raise
            except BudgetExhausted as exc:
                errors.append(f"{model.id}: {exc}")
                spent.append(str(exc))
                continue
            except LlmError as exc:
                errors.append(f"{model.id}: {exc}")
                self.usage.failures.append(f"{model.id}: {exc}")
                if getattr(exc, "fatal", False):
                    # 같은 API의 다른 모델도 같은 키를 쓰므로 부르지 않는다
                    self.blocked[model.api.name] = f"{model.api.label} 키·계정 오류({exc})"
                    blocked = True
                cut_off = cut_off or isinstance(exc, LlmCutOff)
                continue
            if self.cache is None:
                return answer
            stored = {k: v for k, v in answer.__dict__.items() if k != "cached"}
            # 답에 든 키 원문(요청에 쓰지 않은 키 포함)은 캐시에 남기지 않는다
            stored = json.loads(self._redact(json.dumps(stored, ensure_ascii=False)))
            self.cache.put(ResponseCache.key(body), stored)
            return LlmAnswer(**stored)
        if len(spent) == len(payloads):
            raise BudgetExhausted("; ".join(dict.fromkeys(spent)))
        raise (LlmCutOff if cut_off and not blocked else LlmError)("; ".join(errors))

    def _raise_if_cost_limit_reached(self) -> None:
        if self.usage.cost_limit_reached:
            raise CostLimitReached(
                f"실행당 비용 한도(${self.max_cost_usd:g})에 닿아 남은 모델 호출을 하지 않는다"
            )

    def _check_cost_before_sending(self, model: ModelChoice, body: dict) -> None:
        """보내기 전에 이 요청이 최악의 경우에도 한도를 넘지 않는지 본다(넘으면 보내지 않는다).

        입력은 글자 수만큼의 토큰으로, 출력은 `max_tokens`만큼으로 어림한다.
        """
        self._raise_if_cost_limit_reached()
        if self.max_cost_usd is None or model.price is None:
            return
        input_chars = len(json.dumps(body["messages"], ensure_ascii=False))
        worst = model.price.cost(input_chars, body["max_tokens"])
        if self.usage.cost_usd + worst > self.max_cost_usd:
            self.usage.cost_limit_reached = True
            raise CostLimitReached(
                f"실행당 비용 한도(${self.max_cost_usd:g})를 넘을 수 있어 {model.id} 호출을 하지 "
                f"않는다(지금까지 약 ${self.usage.cost_usd:.4f}, 이 요청은 최대 약 ${worst:.4f})"
            )

    def _call_with_retries(self, model: ModelChoice, body: dict) -> LlmAnswer:
        """일시적 오류(네트워크, 5xx, 키 풀 밖의 429)는 여기에서만 다시 시도한다."""
        for attempt in range(self.retries + 1):
            try:
                return self._call(model, body)
            except _Retryable as exc:
                if attempt == self.retries:
                    raise LlmError(str(exc)) from exc
                self.sleep(exc.wait if exc.wait is not None else self.backoff * (attempt + 1))
        raise AssertionError("unreachable")

    def _call(self, model: ModelChoice, body: dict) -> LlmAnswer:
        """슬롯을 먼저 받고, 키 풀이 있으면 그다음 키를 예약해 보낸다.

        슬롯을 기다리는 동안 키를 쥐지 않는다. 키를 바꿔 다시 보내는 동안은 슬롯을 쥔다.
        """
        scheduled = self.scheduler is not None and (
            self.scheduled_apis is None or model.api.name in self.scheduled_apis
        )
        try:
            slot = (
                self.scheduler.acquire(max_wait_s=self.max_slot_wait_s)
                if scheduled
                else nullcontext()
            )
        except SchedulerError as exc:
            raise LlmError(str(exc)) from exc
        with slot as permit:
            if model.api != NVIDIA or self.nvidia_pool is None:
                return self._send(model, body, None, permit)
            try:
                return self.nvidia_pool.run_with_key(
                    lambda reservation: self._send(model, body, reservation, permit),
                    max_wait_s=self.max_pool_wait_s,
                    sleep=self.sleep,
                )
            except KeyPoolGaveUp as exc:
                if exc.key_problem:
                    raise _fatal(f"{exc} ({NVIDIA.key_name} 키나 계정을 확인)") from exc
                raise LlmError(str(exc)) from exc

    def _headers(self, api: Api, api_key: str | None = None) -> dict[str, str]:
        token = api_key if api_key is not None else self.keys[api.name]
        headers = {"Authorization": f"Bearer {token}"}
        if api == OPENROUTER:
            headers["X-Title"] = APP_TITLE  # OpenRouter의 앱 이름 표시
        return headers

    def _redact(self, text: str) -> str:
        for secret in self.keys.values():
            if secret:
                text = text.replace(secret, "[REDACTED]")
        return self.nvidia_pool.redact(text) if self.nvidia_pool is not None else text

    def _send(
        self,
        model: ModelChoice,
        body: dict,
        reservation: NvidiaReservation | None,
        permit: AiCallPermit | None,
    ) -> LlmAnswer:
        if reservation is None:
            if self._last_request is not None:
                wait = self.min_interval - (self.clock() - self._last_request)
                if wait > 0:
                    self.sleep(wait)
            self._last_request = self.clock()
        api_key = reservation.api_key if reservation else None
        headers = self._headers(model.api, api_key)

        leases = tuple(lease for lease in (reservation, permit) if lease is not None)
        try:
            _raise_if_lost(leases)  # 보내기 전: 키를 기다리는 동안 슬롯을 잃었을 수 있다
            self._check_cost_before_sending(model, body)
            # 보낼 때만 하루 한도와 요청 수를 센다(보내지 않은 시도는 세지 않는다)
            self.budgets[model.api.name].spend()
            self.usage.requests += 1
            # 무료 추론 모델은 답이 늦다(구간 13곳에 107초)
            response = self.http.post(model.api.url, json=body, headers=headers, timeout=300)
            response = self._wait_for_result(model.api, response, headers, leases)
            _raise_if_lost(leases)  # 받은 뒤: 기다리는 동안 잃었으면 이 답을 쓰지 않는다
        except LeaseLostError as exc:  # 다른 프로세스가 같은 키·슬롯을 썼을 수 있다
            raise _Retryable(f"{exc}: 받은 답을 버리고 다시 보낸다") from exc
        except httpx.HTTPError as exc:
            raise _Retryable(self._redact(f"{type(exc).__name__}: {exc}")) from exc
        try:
            data = response.json()
        except ValueError:
            data = {}
        if not isinstance(data, dict):
            data = {}
        error = data.get("error")
        code = error.get("code") if isinstance(error, dict) else None
        status = response.status_code
        retry_after = response.headers.get("Retry-After")
        message = self._redact(f"HTTP {status}: {_message(data)}")
        if reservation is not None:
            key_status = status if status in KEY_STATUSES else code
            if key_status in KEY_STATUSES:  # 키 거절은 키 풀에 보고만 한다
                raise KeyRejected(key_status, message, retry_after=retry_after)
        if status in RETRYABLE or code in RETRYABLE:
            raise _Retryable(
                message,
                wait=float(retry_after) if retry_after and retry_after.isdigit() else None,
            )
        if status in (401, 402, 403):
            raise _fatal(f"{message} ({model.api.key_name} 키나 계정을 확인)")
        if status != 200 or error:
            raise LlmError(message)
        tokens = _tokens(data)
        # 쓰지 못한 답(잘린 답, JSON이 아닌 답)의 토큰도 이미 쓴 것이라 센다
        self.usage.prompt_tokens += tokens["prompt_tokens"]
        self.usage.completion_tokens += tokens["completion_tokens"]
        self.usage.reasoning_tokens += tokens["reasoning_tokens"]
        if model.price is not None:
            self.usage.cost_usd += model.price.cost(
                tokens["prompt_tokens"], tokens["completion_tokens"]
            )
            if self.max_cost_usd is not None and self.usage.cost_usd >= self.max_cost_usd:
                self.usage.cost_limit_reached = True
        try:
            choice = data["choices"][0]
            if choice.get("finish_reason") == "length":
                raise LlmCutOff(f"답이 max_tokens({body['max_tokens']})에서 잘렸다(추론이 길었음)")
            parsed = _json_from_content(choice["message"]["content"] or "")
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise LlmError(f"JSON 답을 읽지 못함: {exc}") from exc
        self.usage.models[model.id] += 1
        self.usage.providers[model.api.name] += 1
        served_by = f"{data.get('model', model.id)} @ {data.get('provider') or model.provider}"
        return LlmAnswer(
            data=parsed,
            model=model.id,
            served_by=served_by,
            **tokens,
        )

    def _wait_for_result(
        self,
        api: Api,
        response: httpx.Response,
        headers: dict[str, str],
        leases: tuple[Lease, ...] = (),
    ) -> httpx.Response:
        """NVIDIA는 답이 늦으면 202와 요청 id(NVCF-REQID)를 준다. 답이 나올 때까지 묻는다."""
        polls = 0
        while response.status_code == 202:
            _raise_if_lost(leases)
            request_id = response.headers.get("NVCF-REQID", "")
            if api.status_url is None or not REQUEST_ID.fullmatch(request_id):
                raise LlmError("HTTP 202(처리 중)인데 답을 물을 요청 id가 없다")
            if polls == self.max_polls:
                raise LlmError(f"답을 {polls}번 물어도 처리 중이라 그만둠")
            polls += 1
            self.sleep(self.poll_interval)
            url = api.status_url.format(id=request_id)
            response = self.http.get(url, headers=headers, timeout=300)
        return response


def _raise_if_lost(leases: tuple[Lease, ...]) -> None:
    for lease in leases:
        lease.raise_if_lost()


class _Retryable(Exception):
    def __init__(self, message: str, wait: float | None = None) -> None:
        super().__init__(message)
        self.wait = wait


def _fatal(message: str) -> LlmError:
    error = LlmError(message)
    error.fatal = True  # 키·계정 문제: 같은 API의 예비 모델도 같은 키라 시도하지 않는다
    return error


def _tokens(data) -> dict:
    """응답의 usage에서 토큰 수를 꺼낸다(없거나 형식이 다르면 0)."""
    try:
        usage = data.get("usage") or {}
        details = usage.get("completion_tokens_details") or {}
        return {
            "prompt_tokens": int(usage.get("prompt_tokens") or 0),
            "completion_tokens": int(usage.get("completion_tokens") or 0),
            "reasoning_tokens": int(details.get("reasoning_tokens") or 0),
        }
    except (AttributeError, TypeError, ValueError):
        return {"prompt_tokens": 0, "completion_tokens": 0, "reasoning_tokens": 0}


def _message(data: dict) -> str:
    """오류 응답의 문장(OpenRouter: error.message, NVIDIA: detail·title·message)."""
    error = data.get("error")
    if isinstance(error, dict):
        message = error.get("message", "")
    else:
        message = error or data.get("detail") or data.get("title") or data.get("message") or ""
    message = str(message)[:300] or "응답 형식 오류"
    if "data policy" in message.lower() or "privacy" in message.lower():
        message += " (OpenRouter 계정의 Privacy 설정에서 무료 모델 사용을 허용해야 할 수 있음)"
    return message
