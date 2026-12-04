"""패치 에이전트의 LLM 연결(명령줄과 실행 API가 같이 쓴다).

점검기와 같은 키(저장소 루트 .env)·하루 한도·모델 순서를 쓴다. 기본은 NVIDIA API의 Nemotron이고,
키가 없으면 OpenRouter를 쓴다. 응답이 실패하면 예비 모델로 넘긴다.
"""

from __future__ import annotations

from types import SimpleNamespace

import httpx

from checker.llm import (
    APIS,
    LlmClient,
    ResponseCache,
    choose_models,
    load_api_keys,
    make_budget,
)
from patcher.target import AI

LLM_STATE = AI.parent / "data" / "snapshots" / "_llm"


def llm_options(use_llm: bool = True, llm_api: str = "auto") -> SimpleNamespace:
    """명령줄 옵션과 같은 모양의 설정(실행 API용)."""
    limits = {f"{api.name}_daily_limit": api.daily_limit for api in APIS}
    return SimpleNamespace(no_llm=not use_llm, llm_api=llm_api, **limits)


def llm_client(args, http: httpx.Client, cache: ResponseCache | None = None):
    """(LLM 클라이언트 또는 None, 쓰지 못하는 까닭)."""
    if args.no_llm:
        return None, "--no-llm"
    keys = load_api_keys(AI.parent)
    for api in APIS:
        if args.llm_api == api.name and api.name not in keys:
            return None, f"{api.label} 키가 없음(저장소 루트 .env의 {api.key_name})"
    models = choose_models(args.llm_api, keys)
    if not models:
        return None, "LLM 키가 없음(저장소 루트 .env)"
    budgets = {
        m.api.name: make_budget(LLM_STATE, m.api, getattr(args, f"{m.api.name}_daily_limit"))
        for m in models
    }
    cache = cache or ResponseCache(LLM_STATE / "cache")
    return LlmClient(keys, http, budgets, cache, models=models), ""
