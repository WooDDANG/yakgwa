"""공식 출처 점검 입력(`official_sources`)의 수집·점검 단계(#291, 설계서 §8.6).

유지보수 실행 하나가 공식 출처 수집 → 원문 스냅샷 → 규칙 대조·LLM 분류 → 점검 결과까지 만든다.
그다음은 점검 결과 입력과 같은 경로(`patcher.backend.BackendHarness`: Delta v2 → 적용·검증 →
DATA 수정안·변경 보고서)를 탄다. 점검기(`checker`)의 수집·대조·분류를 그대로 쓰고, 새로 만드는
것은 단계 이벤트와 실패 처리뿐이다.

- 규칙 대조는 기준 커밋의 정책 원본 사본(`policy_root`)으로 한다. 실제 저장소 작업 트리의 정책
  원본은 읽지도 쓰지도 않는다. 원문 스냅샷은 점검기와 같은 스냅샷 저장소(`data/snapshots/`, Git
  밖)에 남긴다. Delta v2의 근거(원문 해시·발췌)가 이 스냅샷을 가리키기 때문이다.
- 출처마다 점검 결과(변경 없음·바뀜·수집 실패)와 재시도를 `CHECKING_SOURCES` 단계 이벤트로 남긴다.
- 일부 출처의 수집 실패는 점검 결과의 출처 알림(`source_alerts`)이 되고, 실제 BE 대상 실행이
  사람 확인 필요 항목으로 넘긴다. 요청한 출처를 하나도 수집하지 못하면 실행 오류다.
- 출처 ID는 BE 출처 ID다(ADR-0011). 점검기는 BE 출처 목록에 있는 출처만 점검하고, 요청의
  `source_ids`에 예전 점검기 출처 ID가 있으면 출처 directory(`checker.source_directory`)로 지금 ID로
  옮긴다.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

import httpx

from checker.capabilities import CAPABILITIES_REF, Capabilities
from checker.compare import compare
from checker.config import Source
from checker.pipeline import Outcome, run
from checker.report import build_report
from checker.rules import load_rules
from checker.source_checks import build_source_checks
from checker.source_directory import SourceDirectory
from checker.store import SnapshotStore
from checker.triage import triage
from checker.triage_models import load_logic_types
from llm.client import LlmClient
from patcher.backend import RunError

STATUS_KO = {
    "baseline": "처음 점검이라 기준 스냅샷으로 저장했다",
    "unchanged": "본문이 바뀌지 않았다",
    "not_modified": "서버가 바뀌지 않았다고 답했다(304)",
    "noise_only": "원문은 바뀌었지만 정규화한 본문은 같다(문구 밖·레이아웃만 바뀜)",
    "changed": "본문이 바뀌었다",
    "error": "수집하지 못했다",
}


class CollectionError(RunError):
    """요청한 공식 출처를 하나도 수집하지 못했다(실행 오류)."""


class Collected(NamedTuple):
    report: dict  # 점검 결과(contracts/check-result.schema.json)
    snapshots: list[dict]  # 비교한 원문 스냅샷(ChangeProposal.snapshots)
    failed: list[str]  # 수집하지 못한 출처 ID
    source_checks: list[dict]  # 출처마다의 점검 내역(source-check-summary 계약의 sources)
    title: str | None = None  # 모델이 쓴 실행 제목


def select_sources(directory: SourceDirectory, source_ids: list[str] | None) -> list[Source]:
    """요청의 source_ids → 점검할 출처(없으면 전부). 모르는 ID가 있으면 ValueError."""
    sources = directory.collected()
    if not source_ids:
        return sources
    known = {source.id: source for source in sources}
    current = [directory.current_id(source_id) for source_id in source_ids]
    unknown = [source_id for source_id in current if source_id not in known]
    if unknown:
        raise ValueError(f"점검기 공식 출처 목록(sources.toml)에 없는 출처: {', '.join(unknown)}")
    chosen = dict.fromkeys(current)  # 순서를 지키고 겹친 ID를 하나로
    return [known[source_id] for source_id in chosen]


def _describe(outcome: Outcome) -> str:
    text = f"공식 출처 {outcome.source_id}: {STATUS_KO.get(outcome.status, outcome.status)}"
    if outcome.status == "changed":
        parts = []
        if outcome.hunks:
            parts.append(f"본문 {len(outcome.hunks)}곳")
        if outcome.row_changes:
            rows = sum(len(items) for items in outcome.row_changes.values())
            parts.append(f"표 행 {rows}개")
        if parts:
            text += f"({', '.join(parts)})"
    alerts = "; ".join(f"{a['type']} {a['detail']}" for a in outcome.alerts)
    if alerts:
        text += f". 알림: {alerts}"
    return text


def collect(
    sources: list[Source],
    *,
    fetch_client: httpx.Client,
    store: SnapshotStore,
    policy_root: Path,
    llm_client: LlmClient | None,
    llm_reason: str,
    emit: Callable[[str, str], None],
    delay: float = 1.0,
) -> Collected:
    """공식 출처를 수집·점검해 점검 결과를 만든다.

    policy_root: 기준 커밋의 정책 원본 사본(`data/policies`에 해당하는 폴더).
    점검 결과의 모델 사용량(`llm_usage`·`llm_calls`)은 출처 점검 내역의 번역·요약 호출까지 센다.
    """
    emit("CHECKING_SOURCES", f"공식 출처 {len(sources)}곳을 수집한다")
    previous = {source.id: store.load(source.id)[0] for source in sources}

    def on_outcome(outcome: Outcome) -> None:
        if outcome.attempts > 1:
            emit(
                "CHECKING_SOURCES",
                f"공식 출처 {outcome.source_id}: 내려받기를 {outcome.attempts - 1}번 재시도했다",
            )
        emit("CHECKING_SOURCES", _describe(outcome))

    checked_at, outcomes = run(sources, fetch_client, store, delay=delay, on_outcome=on_outcome)
    failed = [o.source_id for o in outcomes if o.status == "error"]
    if outcomes and len(failed) == len(outcomes):
        raise CollectionError(f"공식 출처를 하나도 수집하지 못했다: {', '.join(failed)}")
    if failed:
        emit(
            "CHECKING_SOURCES",
            f"일부 공식 출처를 수집하지 못했다({', '.join(failed)}). "
            "사람 확인 필요 항목으로 넘기고 나머지 출처로 계속한다",
        )

    ruleset = load_rules(policy_root) if any(policy_root.rglob("*.json")) else None
    by_id = {source.id: source for source in sources}
    comparison = compare(outcomes, by_id, ruleset, checked_at) if ruleset else None
    if any(o.hunks for o in outcomes):
        how = (
            "LLM으로 분류한다" if llm_client else f"LLM 없음({llm_reason}): 사람 확인 필요로 넘긴다"
        )
        emit("CHECKING_SOURCES", f"바뀐 본문을 {how}")
    capability_file = policy_root.parent.parent / CAPABILITIES_REF
    capabilities = Capabilities.load(capability_file) if capability_file.is_file() else None
    llm = triage(
        outcomes,
        comparison,
        ruleset,
        by_id,
        llm_client,
        checked_at,
        llm_reason,
        capabilities=capabilities,
        logic_types=load_logic_types(policy_root),
    )
    report = build_report(
        checked_at,
        outcomes,
        comparison,
        ruleset.release if ruleset else None,
        llm,
        ruleset.loaded() if ruleset else None,
    )
    emit(
        "CHECKING_SOURCES",
        f"점검 결과: 규칙 변경 제안 {len(report['changes'])}건, 검토 필요 "
        f"{len(report['needs_review'])}건, 의미 변화 없음 {len(report['llm_dismissed'])}건, "
        f"출처 알림 {len(report['source_alerts'])}건",
    )
    snapshots = _snapshots(outcomes, previous, store, checked_at)
    source_checks, title = build_source_checks(outcomes, report, snapshots, llm_client)
    if llm_client is not None:  # 점검 결과를 만든 뒤 번역·요약에도 같은 클라이언트를 불렀다
        report["llm_usage"] = llm_client.usage.as_dict(llm_client.budgets)
        report["llm_calls"] = report["llm_usage"]["requests"]
    return Collected(report, snapshots, failed, source_checks, title)


def _snapshots(outcomes: list[Outcome], previous: dict, store: SnapshotStore, checked_at: str):
    """수집한 출처마다 이전·새 원문 해시(수집하지 못한 출처는 뺀다)."""
    snapshots = []
    for outcome in outcomes:
        state, _ = store.load(outcome.source_id)
        if outcome.status == "error" or state is None or not state.raw_sha256:
            continue
        before = previous.get(outcome.source_id)
        snapshots.append(
            {
                "source_id": outcome.source_id,
                "source_url": outcome.fetched_url or outcome.url,
                "fetched_at": checked_at,
                "previous_hash": before.raw_sha256 if before and before.raw_sha256 else None,
                "new_hash": state.raw_sha256,
            }
        )
    return snapshots
