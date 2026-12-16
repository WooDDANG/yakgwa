"""NVIDIA Nemotron 하나로 고정한 LlmClient(예비 모델 없음). 키는 LlmSettings.from_repo가 읽는다."""

from __future__ import annotations

from contextlib import ExitStack, contextmanager
from pathlib import Path

import httpx

from llm.client import NEMOTRON_NVIDIA, LlmSettings, build_llm_client

REPO = Path(__file__).resolve().parents[3]
LLM_STATE = (
    REPO / "data" / "snapshots" / "_llm"
)  # 기존 평가와 같은 하루 요청 수 장부(한도를 함께 센다)
COUNTERS = ("requests", "prompt_tokens", "completion_tokens")


@contextmanager
def nvidia_client(daily_limit: int = 300):
    settings = LlmSettings.from_repo(
        REPO,
        enabled=True,
        api=NEMOTRON_NVIDIA.api.name,
        daily_limits={NEMOTRON_NVIDIA.api.name: daily_limit},
        models=(NEMOTRON_NVIDIA,),
    )
    with ExitStack() as stack:
        http = stack.enter_context(httpx.Client())
        client, why = build_llm_client(settings, LLM_STATE, http)
        if client is None:
            raise RuntimeError(f"LLM 클라이언트를 만들 수 없다: {why}")
        stack.enter_context(client)
        yield client


def snapshot(client) -> dict:
    return {k: getattr(client.usage, k) for k in COUNTERS}


def spent(client, before: dict) -> dict:
    now = snapshot(client)
    return {
        "llm_calls": now["requests"] - before["requests"],
        "tokens": {
            "prompt": now["prompt_tokens"] - before["prompt_tokens"],
            "completion": now["completion_tokens"] - before["completion_tokens"],
        },
    }
