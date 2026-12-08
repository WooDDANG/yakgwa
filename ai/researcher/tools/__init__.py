"""연구 에이전트의 읽기 전용 도구(#293, 설계서 §8.3).

연구 루프(#294)가 모델의 도구 요청을 `call_tool(context, name, arguments)`로 넘기면, 입력을 도구의
입력 계약(JSON Schema)으로 검사하고 도구를 실행해 출력 계약에 맞는 결과를 돌려준다. 모델에게 보여 줄
도구 목록은 `tool_specs()`다. 도구는 모듈마다 구현과 입력·출력 스키마를 함께 두고, 이 모듈이 등록한다.

- `regulation`: `get_regulatory_context`(나라·영역 → 규제 영역, 기관, 용어: `reference/regulation/`),
  `find_related_sources`(출처 ID나 영역 → 관련 출처 후보: 출처 레지스트리의 관계)
- `documents`: `get_document`(출처 ID·원문 해시·위치 → 원문 줄·표 행과 해시),
  `compare_snapshots`(이전·지금 원문 해시 → 줄·표 행 차이). 모두 원문 스냅샷 저장소를 읽는다.
- `policy`: `search_policy_rules`(성분·규칙 유형 등 → 현행 규정), `resolve_substance`(원문 성분명 →
  확정 INN 또는 후보), `check_rule_support`(규칙 유형·적용 대상·파라미터 → 지원 여부와 이유).
  기준 커밋의 `data/policies/`와 capability 목록만 읽는다.
- `simulation`: `simulate_assessment`(합성 입력, 후보 규정 → 기준·후보 판정 비교). 주입한 격리 판정
  실행기(보통 `patcher.simulation.RepoSimulator`: 실제 BE 판단 엔진을 MySQL 없이 샌드박스에서
  돌린다, #323)가 판정한다.
- `web`: `fetch_official_document`(URL → 공식 문서 본문: 공식 host allowlist 안의 웹, 저장하지 않음)

모든 도구는 읽기만 한다. 파일·DB·Git에 쓰지 않고, 웹 조회는 `researcher.web`의 제약(HTTPS, host
allowlist, 리다이렉트 검증, 크기 제한, 사설 주소 차단)을 거친다. 기준 커밋·저장소 위치·allowlist는
연구 루프가 `ResearchContext`로 정하며 모델이 도구 인자로 바꿀 수 없다. 출력은 도구마다 크기 한도가
있고, 원문 본문은 `external: true`로 표시한 외부 데이터다.

`submit_proposal`·`escalate`(설계서 §8.3)는 연구 루프의 종료 동작이라 #294가 만든다.
"""

from __future__ import annotations

import json

from jsonschema import Draft202012Validator

from researcher.tools import documents, policy, regulation, simulation, web
from researcher.tools._common import MAX_LINES, Tool
from researcher.tools.context import (
    AssessmentSimulator,
    ResearchContext,
    ToolError,
    official_hosts,
)

__all__ = [
    "MAX_LINES",
    "TOOLS",
    "AssessmentSimulator",
    "ResearchContext",
    "Tool",
    "ToolError",
    "call_tool",
    "official_hosts",
    "tool_specs",
]

MAX_OUTPUT_CHARS = 80_000  # 도구 결과 하나(JSON) 전체

# 모델에게 보여 주는 도구 순서
ORDER = (
    "get_regulatory_context",
    "get_document",
    "find_related_sources",
    "compare_snapshots",
    "search_policy_rules",
    "resolve_substance",
    "check_rule_support",
    "simulate_assessment",
    "fetch_official_document",
)


def _register() -> dict[str, Tool]:
    found = {
        tool.name: tool
        for module in (regulation, documents, policy, simulation, web)
        for tool in module.TOOLS
    }
    if set(found) != set(ORDER):
        raise RuntimeError(f"등록된 도구와 ORDER가 다르다: {sorted(set(found) ^ set(ORDER))}")
    return {name: found[name] for name in ORDER}


TOOLS: dict[str, Tool] = _register()


def tool_specs() -> list[dict]:
    """모델에게 보여 줄 도구 목록(이름, 설명, 입력 JSON Schema)."""
    return [tool.spec() for tool in TOOLS.values()]


def call_tool(ctx: ResearchContext, name: str, arguments: object) -> dict:
    """도구 하나를 실행한다. 성공이면 {ok: true, output}, 아니면 {ok: false, error: {code, message}}.

    입력은 도구의 입력 계약으로 먼저 검사한다. 예외를 밖으로 던지지 않으므로 연구 루프는 결과를
    그대로 모델에게 돌려줄 수 있다.
    """

    def failed(code: str, message: str, detail: dict | None = None) -> dict:
        return {
            "ok": False,
            "tool": name,
            "error": {"code": code, "message": message, "detail": detail or {}},
        }

    tool = TOOLS.get(name)
    if tool is None:
        return failed("UNKNOWN_TOOL", f"없는 도구다: {name}", {"tools": sorted(TOOLS)})
    errors = sorted(
        Draft202012Validator(tool.input_schema).iter_errors(arguments), key=lambda e: e.path
    )
    if errors:
        return failed(
            "INVALID_INPUT",
            "; ".join(
                f"{'/'.join(map(str, e.absolute_path)) or '(입력)'}: {e.message}"
                for e in errors[:5]
            ),
        )
    try:
        output = tool.run(ctx, arguments)
    except ToolError as exc:
        return failed(exc.code, exc.message, exc.detail)
    problems = list(Draft202012Validator(tool.output_schema).iter_errors(output))
    if problems:
        return failed("INVALID_OUTPUT", f"도구 출력이 계약과 맞지 않는다: {problems[0].message}")
    if len(json.dumps(output, ensure_ascii=False)) > MAX_OUTPUT_CHARS:
        return failed("OUTPUT_TOO_LARGE", f"도구 출력이 한도({MAX_OUTPUT_CHARS}자)를 넘었다")
    return {"ok": True, "tool": name, "output": output}
