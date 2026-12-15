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

import json
import re
import threading
import time
from collections.abc import Callable
from contextlib import nullcontext
from pathlib import Path

import httpx

from llm.budget import (
    USAGE_COUNTS,
    Budget,
    BudgetExhausted,
    CostLimitReached,
    LlmAnswer,
    LlmCutOff,
    LlmError,
    LlmUsage,
    make_budget,
    merge_usage,
    today_utc,
)
from llm.nvidia_scheduler import (
    KEY_STATUSES,
    AiCallPermit,
    AiCallScheduler,
    KeyPoolGaveUp,
    KeyRejected,
    Lease,
    LeaseLostError,
    NvidiaKeyPool,
    NvidiaReservation,
    SchedulerError,
    parse_retry_after_ms,
    scheduler_db_path,
)
from llm.settings import (
    APIS,
    AUTO_APIS,
    BACKUP,
    DEFAULT_MAX_COST_USD,
    DEFAULT_MODELS,
    ERNIE,
    GPT_4O_MINI,
    KNOWN_MODELS,
    MAX_MAX_COST_USD,
    MUSE_EMBER,
    NEMOTRON,
    NEMOTRON_NVIDIA,
    NVIDIA,
    OPENAI,
    OPENROUTER,
    PRIMARY,
    PROVIDERS,
    Api,
    LlmSettings,
    ModelChoice,
    _check_count,
    _no_key,
    _price_override,
    add_llm_args,
    choose_models,
    custom_model,
)

__all__ = [
    "APIS",
    "APP_TITLE",
    "AUTO_APIS",
    "BACKUP",
    "DEFAULT_MAX_COST_USD",
    "DEFAULT_MODELS",
    "ERNIE",
    "MUSE_EMBER",
    "GPT_4O_MINI",
    "KNOWN_MODELS",
    "MAX_MAX_COST_USD",
    "NEMOTRON",
    "NEMOTRON_NVIDIA",
    "NVIDIA",
    "OPENAI",
    "OPENROUTER",
    "PRIMARY",
    "PROVIDERS",
    "REQUEST_ID",
    "RETRYABLE",
    "USAGE_COUNTS",
    "Api",
    "Budget",
    "BudgetExhausted",
    "CostLimitReached",
    "LlmAnswer",
    "LlmClient",
    "LlmCutOff",
    "LlmError",
    "LlmSettings",
    "LlmUsage",
    "ModelChoice",
    "_check_count",
    "_no_key",
    "_price_override",
    "add_llm_args",
    "build_llm_client",
    "choose_models",
    "custom_model",
    "make_budget",
    "merge_usage",
    "today_utc",
]

APP_TITLE = "yakgwa-change-checker"
RETRYABLE = {408, 429, 500, 502, 503, 504}
REQUEST_ID = re.compile(r"[0-9a-fA-F-]{36}")  # NVIDIA의 202 응답에 오는 요청 id(UUID)


def build_llm_client(
    settings: LlmSettings,
    state_dir: Path,
    http: httpx.Client,
    *,
    now_ms: Callable[[], int] | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[LlmClient | None, str]:
    """설정 객체만 보고 예산·NVIDIA 키 풀·동시성 스케줄러를 조립한다.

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
    scheduled = {NVIDIA.name, OPENROUTER.name} & {m.api.name for m in models}
    scheduler = (
        AiCallScheduler(db, limit=settings.concurrency, sleep=sleep, **clock) if scheduled else None
    )
    client = LlmClient(
        keys,
        http,
        budgets,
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
        # 호출이 병렬일 때 집계(요청 수·토큰·비용)와 비용 한도 검사를 맞추는 잠금.
        # 하루 요청 수 파일은 Budget이, 키 풀·슬롯은 SQLite 트랜잭션이 따로 지킨다
        self._lock = threading.Lock()
        self._pace_lock = threading.Lock()  # 키 풀이 없을 때 요청 간격(min_interval)을 지킨다
        self._reserved_cost = 0.0  # 보냈지만 아직 답을 받지 못한 요청들의 최악 비용

    @property
    def concurrency(self) -> int:
        """한 실행에서 함께 보낼 호출 수(AI_CALL_CONCURRENCY). 슬롯 스케줄러가 없으면 1."""
        return self.scheduler.limit if self.scheduler is not None else 1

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
        errors: list[str] = []
        spent: list[str] = []  # 한도를 다 쓴 API의 문장
        cut_off = blocked = False
        for model, body in payloads:
            if model.api.name in self.blocked:
                errors.append(f"{model.id}: {self.blocked[model.api.name]}")
                blocked = True
                continue
            try:
                return self._call_with_retries(model, body)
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
        if len(spent) == len(payloads):
            raise BudgetExhausted("; ".join(dict.fromkeys(spent)))
        raise (LlmCutOff if cut_off and not blocked else LlmError)("; ".join(errors))

    def _raise_if_cost_limit_reached(self) -> None:
        if self.usage.cost_limit_reached:
            raise CostLimitReached(
                f"실행당 비용 한도(${self.max_cost_usd:g})에 닿아 남은 모델 호출을 하지 않는다"
            )

    def _check_cost_before_sending(self, model: ModelChoice, body: dict) -> float:
        """보내기 전에 이 요청이 최악의 경우에도 한도를 넘지 않는지 본다(넘으면 보내지 않는다).

        입력은 글자 수만큼의 토큰으로, 출력은 `max_tokens`만큼으로 어림한다. 아직 답을 받지 못한
        요청들의 최악 비용도 더해 본다. 이 요청의 최악 비용을 돌려준다(self._lock을 쥐고 부른다).
        """
        self._raise_if_cost_limit_reached()
        if self.max_cost_usd is None or model.price is None:
            return 0.0
        input_chars = len(json.dumps(body["messages"], ensure_ascii=False))
        worst = model.price.cost(input_chars, body["max_tokens"])
        if self.usage.cost_usd + self._reserved_cost + worst > self.max_cost_usd:
            self.usage.cost_limit_reached = True
            raise CostLimitReached(
                f"실행당 비용 한도(${self.max_cost_usd:g})를 넘을 수 있어 {model.id} 호출을 하지 "
                f"않는다(지금까지 약 ${self.usage.cost_usd:.4f}, 이 요청은 최대 약 ${worst:.4f})"
            )
        return worst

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
        response, reserved = self._post(model, body, reservation, permit)
        try:
            return self._read_answer(model, body, reservation, response)
        finally:
            with self._lock:
                self._reserved_cost -= reserved

    def _post(
        self,
        model: ModelChoice,
        body: dict,
        reservation: NvidiaReservation | None,
        permit: AiCallPermit | None,
    ) -> tuple[httpx.Response, float]:
        """요청을 보내 답을 받는다. 답과, 답을 읽을 때까지 잡아 둔 최악 비용을 돌려준다."""
        if reservation is None:
            with self._pace_lock:  # 간격을 두고 한 번에 하나씩 보낸다
                if self._last_request is not None:
                    wait = self.min_interval - (self.clock() - self._last_request)
                    if wait > 0:
                        self.sleep(wait)
                self._last_request = self.clock()
        api_key = reservation.api_key if reservation else None
        headers = self._headers(model.api, api_key)

        leases = tuple(lease for lease in (reservation, permit) if lease is not None)
        reserved = 0.0
        try:
            _raise_if_lost(leases)  # 보내기 전: 키를 기다리는 동안 슬롯을 잃었을 수 있다
            with self._lock:
                worst = self._check_cost_before_sending(model, body)
                # 보낼 때만 하루 한도와 요청 수를 센다(보내지 않은 시도는 세지 않는다)
                self.budgets[model.api.name].spend()
                self.usage.requests += 1
                self._reserved_cost += worst
                reserved = worst
            # 무료 추론 모델은 답이 늦다(구간 13곳에 107초)
            response = self.http.post(model.api.url, json=body, headers=headers, timeout=300)
            response = self._wait_for_result(model.api, response, headers, leases)
            _raise_if_lost(leases)  # 받은 뒤: 기다리는 동안 잃었으면 이 답을 쓰지 않는다
        except LeaseLostError as exc:  # 다른 프로세스가 같은 키·슬롯을 썼을 수 있다
            self._release_cost(reserved)
            raise _Retryable(f"{exc}: 받은 답을 버리고 다시 보낸다") from exc
        except httpx.HTTPError as exc:
            self._release_cost(reserved)
            raise _Retryable(self._redact(f"{type(exc).__name__}: {exc}")) from exc
        except BaseException:
            self._release_cost(reserved)
            raise
        return response, reserved

    def _release_cost(self, reserved: float) -> None:
        with self._lock:
            self._reserved_cost -= reserved

    def _read_answer(
        self,
        model: ModelChoice,
        body: dict,
        reservation: NvidiaReservation | None,
        response: httpx.Response,
    ) -> LlmAnswer:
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
            wait_ms = parse_retry_after_ms(retry_after, default_ms=-1)
            raise _Retryable(message, wait=wait_ms / 1000.0 if wait_ms >= 0 else None)
        if status in (401, 402, 403):
            raise _fatal(f"{message} ({model.api.key_name} 키나 계정을 확인)")
        if status != 200 or error:
            raise LlmError(message)
        tokens = _tokens(data)
        # 쓰지 못한 답(잘린 답, JSON이 아닌 답)의 토큰도 이미 쓴 것이라 센다
        with self._lock:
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
        with self._lock:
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
