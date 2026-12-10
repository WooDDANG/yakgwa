"""실제 BE 대상 수정안의 시뮬레이션(Shadow Impact Diff) 및 독립 정답 평가."""

from __future__ import annotations

from collections.abc import Callable

from checker.pipeline import now_utc
from core.runner import SimulationError
from patcher.backend_helpers import AnswerKey, RunError
from patcher.simulation import (
    RepoSimulator,
    SimulatorFactory,
    impact_rows,
    representative_fixtures,
)
from patcher.state import AgentState
from patcher.truth import backend_notes, check_backend_truth, passed


def load_answer_key(answer_key: AnswerKey | None) -> dict | None:
    """사람이 쓴 독립 정답을 읽는다(#296). 없으면 None, 형식이 틀리면 실행 오류다.

    수집·모델 호출·샌드박스 검증에 비용을 쓰기 전에 부른다.
    """
    if answer_key is None:
        return None
    try:
        return answer_key()
    except ValueError as exc:
        raise RunError(str(exc)) from exc


def build_simulator(
    simulator_for: SimulatorFactory | None, base: dict[str, bytes]
) -> tuple[RepoSimulator | None, str | None]:
    """기준 커밋의 판단 엔진으로 판정하는 격리 판정 실행기. (실행기, 쓸 수 없으면 그 까닭)"""
    if simulator_for is None:
        return None, "격리 판정 실행기가 없다"
    simulator = simulator_for(base)
    why = simulator.problem()
    return (None, why) if why else (simulator, None)


def candidate_snapshot(base: dict[str, bytes], state: AgentState) -> dict[str, bytes]:
    """기준 커밋의 사본에 수정안을 반영한 사본."""
    candidate = {**base, **{p: c.encode("utf-8") for p, c in state.files.items()}}
    for path in state.deleted_files:
        candidate.pop(path, None)
    return candidate


def evaluate_assessment_impact(
    state: AgentState,
    base: dict[str, bytes],
    simulator: RepoSimulator,
    on_stage: Callable[[str, str], None],
) -> None:
    """검증 통과한 수정안의 대표 입력 판정을 기준 정책과 비교한다(Shadow Impact Diff)."""
    candidate = candidate_snapshot(base, state)
    changed = set(state.files) | set(state.deleted_files)
    fixtures, labels = representative_fixtures(base, candidate, changed)
    if not fixtures:
        state.notes.append("대표 입력 판정 비교를 하지 못했다: 대표 입력으로 쓸 검토 품목이 없다")
        return
    on_stage("VALIDATING", f"대표 입력 {len(fixtures)}개를 기준·수정안 정책으로 판정해 비교한다")
    try:
        before = simulator.run(base, fixtures)
        after = simulator.run(candidate, fixtures)
    except SimulationError as exc:
        state.notes.append(f"대표 입력 판정 비교를 하지 못했다: {exc}")
        return
    state.impact = impact_rows(before, after, labels)
    looser = [row["label_ko"] for row in state.impact if row["looser"]]
    if looser:
        state.notes.append(
            f"대표 입력의 판정이 완화된다(승인 전에 꼭 확인): {', '.join(looser[:10])}"
        )


def evaluate_ground_truth(
    state: AgentState,
    base: dict[str, bytes],
    truth: dict,
    simulator: RepoSimulator | None,
    unavailable: str | None,
    on_stage: Callable[[str, str], None],
) -> None:
    """검증 통과한 수정안을 사람이 쓴 독립 정답으로 마지막에 검사한다(#296, ADR-0007).

    틀린 사례가 있거나 검사를 하지 못하면 실행 결과는 검증 실패(FAILED)이고, 그래서 승인
    가능(`approvable`)도 거짓이 된다. 검사 기록은 검증 시도(`GROUND_TRUTH`)로 남는다.
    """
    cases = len(truth["cases"])
    on_stage("EVALUATING", f"독립 정답 {cases}건으로 평가한다")
    started_at = now_utc()
    if simulator is None:
        result = {
            "source": truth["source"],
            "error": unavailable or "격리 판정 실행기가 없다",
            "total": cases,
            "failed": cases,
        }
    else:
        result = check_backend_truth(simulator, base, candidate_snapshot(base, state), truth)
    ok = passed(result)
    state.ground_truth = result
    state.add_validation_attempt("GROUND_TRUTH", started_at, now_utc(), ok, result)
    state.notes += backend_notes(result)
    if not ok:
        state.status = "FAILED"
