"""유지보수 실행 요청의 입력 해석(#62).

요청(PatchRequest)을 어떻게 실행할지(요청 종류, 대상, 입력)로 풀고, 맞지 않으면 InputError로
거절한다. HTTP 어댑터(api.app)와 실행 프로세스(api.worker)가 함께 쓰며, 이 모듈은 둘 중
어느 쪽에도 기대지 않는다.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from typing import NamedTuple

from checker.config import Source
from checker.replay_cases import ReplayCase, default_cases
from checker.source_directory import default_directory
from patcher import official

PURPOSES = ("operation", "demo")
TARGETS = ("backend", "demo")


BACKEND_KINDS = (
    "official_sources",
    "check_result",
    "deltas_v2",
    "revalidation",
)  # 대상이 없으면 실제 BE 대상으로 실행하는 입력


def request_target(request: dict) -> tuple[str, str]:
    """새 요청과 저장된 과거 실행의 요청 종류 및 대상을 읽는다."""
    kind = (request.get("input") or {}).get("kind")
    purpose = request.get("purpose") or "demo"
    target = request.get("target") or ("backend" if kind in BACKEND_KINDS else "demo")
    return purpose, target


class InputError(ValueError):
    """요청의 입력을 실행할 수 없다(없는 시나리오, 형식이 틀린 변경 목록)."""


class Plan(NamedTuple):
    """요청을 어떻게 실행할지: 요청 종류, 대상, 입력."""

    purpose: str
    target: str
    goal: str = ""
    check_result: dict | None = None  # 실제 BE 대상의 점검 결과 입력
    deltas: list | None = None  # 실제 BE 대상의 Delta v2 입력
    sources: list[Source] | None = None  # 실제 BE 대상의 공식 출처 점검 입력
    patch: str | None = None  # 실제 BE 대상의 재검증 입력: 이전 수정안의 diff(patch.diff)
    replay: ReplayCase | None = None  # 공식 출처 점검을 보관본 재생 사례로 할 때 그 사례


def _replay_case(request: dict, case_id: str, allow_replay: bool) -> ReplayCase:
    """요청이 고른 보관본 재생 사례. 서버가 허용하지 않았거나 운영 요청이면 InputError."""
    if not allow_replay:
        raise InputError(
            "이 서버는 보관본 재생 요청을 받지 않는다(YAKGWA_ALLOW_REPLAY=1로 띄운 서버만 받는다)"
        )
    if request_target(request)[0] != "demo":
        raise InputError(
            "보관본 재생은 시연 요청(purpose: demo)으로만 한다(수정안을 승인할 수 없다)"
        )
    case = default_cases().get(case_id)
    if case is None:
        known = ", ".join(sorted(default_cases()))
        raise InputError(f"모르는 보관본 재생 사례: {case_id} (있는 사례: {known})")
    return case


def plan_request(request: dict, *, allow_replay: bool = False) -> Plan:
    """실제 BE 대상으로 실행할 요청을 해석한다.

    allow_replay: 서버가 보관본 재생 사례(`input.replay_case`)를 받는가(`YAKGWA_ALLOW_REPLAY`).
    """
    spec = request["input"]
    kind = spec["kind"]
    purpose, target = request_target(request)
    if purpose not in PURPOSES or target not in TARGETS:
        raise InputError(f"모르는 요청 종류·대상: {purpose}, {target}")
    if target != "backend":
        raise InputError("운영 요청과 시연 요청은 실제 BE 대상에서만 실행한다")
    if kind == "revalidation":
        if (request.get("options") or {}).get("research"):
            raise InputError(
                "재검증은 모델을 부르지 않아 연구 에이전트(options.research)를 쓸 수 없다"
            )
        if not request.get("base_commit"):
            raise InputError("재검증은 새 기준 커밋(base_commit)이 있어야 한다")
    if kind == "check_result":
        result = spec["check_result"]
        goal = f"점검 결과 {result.get('report_id', '')}".strip()
        return Plan(purpose, target, goal, check_result=result)
    if kind == "deltas_v2":
        ids = [str(delta.get("id")) for delta in spec["deltas"]]
        duplicates = sorted(i for i, count in Counter(ids).items() if count > 1)
        if duplicates:
            raise InputError(f"Delta v2 ID가 겹친다: {', '.join(duplicates)}")
        goal = f"Delta v2 {len(ids)}건"
        return Plan(purpose, target, goal, deltas=spec["deltas"])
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
            f"재검증 {spec['proposal_hash'][:12]}" if spec.get("proposal_hash") else "재검증",
            patch=patch,
        )
    if kind == "official_sources":
        case = None
        source_ids = spec.get("source_ids")
        if spec.get("replay_case") is not None:
            case = _replay_case(request, spec["replay_case"], allow_replay)
            if source_ids and source_ids != [case.source]:
                raise InputError(
                    f"보관본 재생 사례 {case.id}는 출처 {case.source}만 점검한다: {source_ids}"
                )
            source_ids = [case.source]
        try:
            sources = official.select_sources(default_directory(), source_ids)
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        goal = f"공식 출처 점검({', '.join(s.id for s in sources)})"
        if case is not None:
            goal = f"보관본 재생 {case.id}: {goal}"
        return Plan(purpose, target, goal, sources=sources, replay=case)
    raise InputError(f"모르는 입력: {kind}")
