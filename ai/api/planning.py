"""유지보수 실행 요청의 입력 해석(#62).

요청(PatchRequest)을 어떻게 실행할지(요청 종류, 대상, 입력)로 풀고, 맞지 않으면 InputError로
거절한다. HTTP 어댑터(api.app)와 실행 프로세스(api.worker)가 함께 쓰며, 이 모듈은 둘 중
어느 쪽에도 기대지 않는다.
"""

from __future__ import annotations

import hashlib
from typing import NamedTuple

from checker.config import Source
from checker.source_directory import default_directory
from patcher import SCENARIOS, official
from patcher.delta import deltas_from_check_result, deltas_from_list, load_deltas
from patcher.truth import truth_for

PURPOSES = ("operation", "demo")
TARGETS = ("backend", "demo")
DEMO_KINDS = ("scenario", "deltas")  # 데모 대상에서만 실행하는 입력


BACKEND_KINDS = (
    "official_sources",
    "check_result",
    "deltas_v2",
    "revalidation",
)  # 대상이 없으면 실제 BE 대상으로 실행하는 입력


def request_target(request: dict) -> tuple[str, str]:
    """요청의 (요청 종류, 대상). 요청 종류가 없으면 시연 요청, 대상이 없으면 입력에 따라 정한다."""
    kind = (request.get("input") or {}).get("kind")
    purpose = request.get("purpose") or "demo"
    target = request.get("target") or ("backend" if kind in BACKEND_KINDS else "demo")
    return purpose, target


class InputError(ValueError):
    """요청의 입력을 실행할 수 없다(없는 시나리오, 형식이 틀린 변경 목록)."""


class RunInput(NamedTuple):
    goal: str
    deltas: list
    truth: dict | None  # 독립 정답(있는 시험 시나리오만)
    hypothetical: bool  # 만든 규칙(가상)으로 된 시험 시나리오: 수정안을 승인할 수 없다


def resolve_input(spec: dict) -> RunInput:
    """요청의 input → 실행할 목표, 변경 목록, 독립 정답, 가상 여부."""
    kind = spec["kind"]
    if kind == "scenario":
        path = SCENARIOS / f"{spec['scenario_id']}.json"
        if not path.exists():
            raise InputError(f"시험 시나리오가 없다: {spec['scenario_id']}")
        meta, deltas = load_deltas(path)
        goal = f"{meta['id']}: {meta['title']}"
        return RunInput(goal, deltas, truth_for(meta["id"]), bool(meta.get("hypothetical")))
    if kind == "deltas":
        deltas = deltas_from_list(spec["deltas"], "request")
        return RunInput(f"변경 목록({len(deltas)}건)", deltas, None, False)
    if kind == "check_result":
        result = spec["check_result"]
        goal = f"점검 결과 {result.get('report_id', '')}".strip()
        try:
            deltas = deltas_from_check_result(result)
        except (KeyError, TypeError, AttributeError) as exc:  # 계약(check-result) 검사가 놓친 모양
            raise InputError(f"점검 결과의 형식이 틀렸다({type(exc).__name__}: {exc})") from exc
        return RunInput(goal, deltas, None, False)
    raise InputError(f"모르는 입력: {kind}")


class Plan(NamedTuple):
    """요청을 어떻게 실행할지: 요청 종류, 대상, 입력."""

    purpose: str
    target: str
    demo: RunInput | None  # 데모 대상의 입력
    goal: str = ""
    check_result: dict | None = None  # 실제 BE 대상의 점검 결과 입력
    deltas: list | None = None  # 실제 BE 대상의 Delta v2 입력
    sources: list[Source] | None = None  # 실제 BE 대상의 공식 출처 점검 입력
    patch: str | None = None  # 실제 BE 대상의 재검증 입력: 이전 수정안의 diff(patch.diff)


def plan_request(request: dict) -> Plan:
    """요청 → 실행 계획. 운영 요청이 데모 대상·시험 시나리오를 가리키면 InputError."""
    spec = request["input"]
    kind = spec["kind"]
    purpose, target = request_target(request)
    if purpose not in PURPOSES or target not in TARGETS:
        raise InputError(f"모르는 요청 종류·대상: {purpose}, {target}")
    if purpose == "operation" and target != "backend":
        raise InputError("운영 요청은 실제 BE 대상만 받는다(데모 대상은 시연 요청으로 실행한다)")
    if purpose == "operation" and kind == "scenario":
        raise InputError("운영 요청에 시험 시나리오를 넣을 수 없다(시연 요청으로 실행한다)")
    if target == "backend" and kind in DEMO_KINDS:
        raise InputError(
            f"{kind} 입력은 데모 대상에서만 실행한다. 실제 BE 대상은 점검 결과나 Delta v2를 받는다"
        )
    if target == "demo" and kind in ("deltas_v2", "official_sources", "revalidation"):
        what = {"deltas_v2": "Delta v2", "revalidation": "재검증"}.get(kind, "공식 출처 점검")
        raise InputError(f"{what} 입력은 실제 BE 대상에서만 실행한다")
    if kind == "revalidation":
        if (request.get("options") or {}).get("research"):
            raise InputError(
                "재검증은 모델을 부르지 않아 연구 에이전트(options.research)를 쓸 수 없다"
            )
        if not request.get("base_commit"):
            raise InputError("재검증은 새 기준 커밋(base_commit)이 있어야 한다")
    if (request.get("options") or {}).get("research") and target != "backend":
        raise InputError("연구 에이전트(options.research)는 실제 BE 대상에서만 쓴다")
    if (request.get("options") or {}).get("assessment_impact") and target != "backend":
        raise InputError("대표 입력 판정 비교(options.assessment_impact)는 실제 BE 대상에서만 쓴다")
    if target == "demo":
        return Plan(purpose, target, resolve_input(spec))
    if kind == "check_result":
        result = spec["check_result"]
        goal = f"점검 결과 {result.get('report_id', '')}".strip()
        return Plan(purpose, target, None, goal, check_result=result)
    if kind == "deltas_v2":
        ids = [str(delta.get("id")) for delta in spec["deltas"]]
        duplicates = sorted({i for i in ids if ids.count(i) > 1})
        if duplicates:
            raise InputError(f"Delta v2 ID가 겹친다: {', '.join(duplicates)}")
        goal = f"Delta v2 {len(ids)}건"
        return Plan(purpose, target, None, goal, deltas=spec["deltas"])
    if kind == "revalidation":
        patch = spec["patch"]
        if (
            spec.get("proposal_hash")
            and hashlib.sha256(patch.encode()).hexdigest() != (spec["proposal_hash"])
        ):
            raise InputError(
                "이전 수정안의 diff가 proposal_hash와 다르다(바뀌었거나 줄바꿈·인코딩이 달라졌다)"
            )
        return Plan(
            purpose,
            target,
            None,
            f"재검증 {spec['proposal_hash'][:12]}" if spec.get("proposal_hash") else "재검증",
            patch=patch,
        )
    if kind == "official_sources":
        try:
            sources = official.select_sources(default_directory(), spec.get("source_ids"))
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        goal = f"공식 출처 점검({', '.join(s.id for s in sources)})"
        return Plan(purpose, target, None, goal, sources=sources)
    raise InputError(f"모르는 입력: {kind}")
