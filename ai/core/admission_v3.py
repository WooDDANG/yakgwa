"""Delta 3.0.0 승인 판정과 격리 검증(#500, ADR-0018).

기준은 정책 원본 커밋이 아니라 BE가 주는 현재 정책(`GET /internal/current-policy`, 읽기 전용)이다.
여기서는 계약, 상태 해시, 미해결 질문·가상, 원문 근거를 본다. 통과한 것만 샌드박스에서 BE가 현재
정책 사본에 적용해 판정한다(변경 전 값·ID·규정 근거 대조는 BE `loaders/current-policy-delta.ts`).
Delta 2.0.0은 계약에 맞지 않으므로 이 경로에서 승인 가능이 될 수 없다.
"""

from __future__ import annotations

from typing import Any

import httpx

from checker.store import SnapshotStore
from core.admission import _evidence_errors, _snapshot_lookup
from core.contracts import contract_validator, format_errors
from core.delta_apply import DataProposal
from core.runner import RepoRunner, SimulationError

CONTRACT = "regulation:delta-v3"


def fetch_current_policy(base_url: str, token: str, *, client: httpx.Client | None = None) -> dict:
    """BE의 현재 정책 한 벌과 상태 해시. 읽기만 한다."""
    response = (client or httpx).get(
        base_url.rstrip("/") + "/internal/current-policy",
        headers={"x-internal-token": token},
        timeout=30,
    )
    response.raise_for_status()
    return response.json()


def admit_v3(delta: Any, store: SnapshotStore, policy: dict) -> list[str]:
    """샌드박스에 넣을 수 없는 이유. 없으면 빈 목록이다."""
    errors = format_errors(contract_validator(CONTRACT), delta)
    if errors:
        return errors
    reasons = _evidence_errors(delta["evidence"], _snapshot_lookup(store))
    if delta["baseStateHash"] != policy["stateHash"]:
        reasons.append("상태 해시가 현재 정책과 다르다(낡은 delta)")
    if delta["unresolvedQuestions"]:
        reasons.append(f"미해결 질문 {len(delta['unresolvedQuestions'])}개")
    if delta["hypothetical"]:
        reasons.append("만든 규칙(가상)으로 된 변경")
    return reasons


def verify_v3(
    delta: Any,
    store: SnapshotStore,
    policy: dict,
    files: dict[str, bytes],
    *,
    runner: Any = None,
) -> tuple[DataProposal, list[dict]]:
    """(검증 결과, 판정이 달라지는 품목). files는 BE 코드가 든 저장소 사본(`repo_snapshot`)이다."""
    delta_id = str(delta.get("id") if isinstance(delta, dict) else None)
    reasons = admit_v3(delta, store, policy)
    if reasons:
        return DataProposal(delta_id, "ESCALATED", reasons), []
    try:
        report = (runner or RepoRunner()).verify_policy_delta(files, policy, delta)
    except SimulationError as exc:
        return DataProposal(delta_id, "FAILED", [str(exc)]), []
    if not report["ok"]:
        return DataProposal(delta_id, "FAILED", report["errors"]), []
    return DataProposal(delta_id, "VALIDATED"), report["changed"]
