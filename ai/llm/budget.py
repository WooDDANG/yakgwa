"""LLM 오류 계층, 일일 요청 예산(Budget), 응답·사용량 집계(LlmUsage)."""

from __future__ import annotations

import fcntl
import json
import os
import threading
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from llm.settings import Api


class LlmError(Exception):
    """LLM 단계를 이번에는 쓸 수 없음(키 오류, 한도, 모든 모델 실패 등)."""


class BudgetExhausted(LlmError):
    pass


class CostLimitReached(BudgetExhausted):
    """실행당 비용 한도(MAX_COST_USD)에 닿았다. 남은 모델 호출은 하지 않고 사람 확인으로 넘긴다."""


class LlmCutOff(LlmError):
    """답이 max_tokens에서 잘렸다(추론이 길었음). 묶음을 나눠 다시 부르면 답을 받을 수 있다."""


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
        self._lock = threading.Lock()  # 호출이 겹쳐도 센 수와 파일이 어긋나지 않게

    @property
    def used(self) -> int:
        return self.data.get(self.today, {}).get("requests", 0)

    def remaining(self) -> int:
        return max(0, self.daily_limit - self.used)

    def spend(self) -> None:
        """요청 하나를 센다. 실행 프로세스가 여럿이어도 잃지 않게 잠그고 파일을 다시 읽어 센다."""
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.with_name(f".{self.path.name}.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                if self.path.exists():
                    self.data = json.loads(self.path.read_text(encoding="utf-8"))
                if self.remaining() <= 0:
                    raise BudgetExhausted(
                        f"오늘 {self.label} 요청 한도({self.daily_limit}회)를 다 썼다"
                    )
                self.data.setdefault(self.today, {})["requests"] = self.used + 1
                temp = self.path.with_name(f".{self.path.name}.{os.getpid()}.tmp")
                temp.write_text(json.dumps(self.data, indent=1, sort_keys=True), encoding="utf-8")
                temp.replace(self.path)


def make_budget(folder: Path, api: Api, daily_limit: int | None = None) -> Budget:
    """API의 하루 요청 수 파일과 한도(주지 않으면 API의 기본 한도)."""
    limit = api.daily_limit if daily_limit is None else daily_limit
    return Budget(folder / api.usage_file, limit, label=api.label)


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


USAGE_COUNTS = ("requests", "cached", "prompt_tokens", "completion_tokens", "reasoning_tokens")


def merge_usage(*reports: dict | None) -> dict | None:
    """클라이언트마다 낸 사용량(`LlmUsage.as_dict`)을 실행 하나의 사용량으로 합친다(없으면 None).

    요청·토큰 수와 추정 비용은 더하고, 모델·공급자별 응답 수는 키마다 더하고, 실패는 잇는다.
    비용 한도는 처음 적힌 값(클라이언트들이 같은 설정을 쓴다), 한도 도달은 하나라도 닿았으면 참,
    오늘 남은 요청 수는 API마다 가장 작은 값(하루 안에서는 줄기만 한다)이다. 어느 사용량에도
    없는 선택 필드는 만들지 않는다.
    """
    given = [report for report in reports if report]
    if not given:
        return None
    present = set().union(*given)

    def tally(key: str) -> dict:
        counts: Counter = Counter()
        for report in given:
            counts.update(report.get(key) or {})
        return dict(counts)

    total: dict = {key: sum(report.get(key) or 0 for report in given) for key in USAGE_COUNTS}
    total["models"] = tally("models")
    total["failures"] = [failure for report in given for failure in report.get("failures") or []]
    if "providers" in present:
        total["providers"] = tally("providers")
    if "estimated_cost_usd" in present:
        cost = sum(report.get("estimated_cost_usd") or 0 for report in given)
        total["estimated_cost_usd"] = round(cost, 6)
    if "max_cost_usd" in present:
        limits = [report.get("max_cost_usd") for report in given]
        total["max_cost_usd"] = next((limit for limit in limits if limit is not None), None)
    if "cost_limit_reached" in present:
        total["cost_limit_reached"] = any(report.get("cost_limit_reached") for report in given)
    if "requests_left_today" in present:
        left: dict = {}
        for report in given:
            for api, count in (report.get("requests_left_today") or {}).items():
                left[api] = min(count, left.get(api, count))
        total["requests_left_today"] = left
    return total
