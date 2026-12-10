"""실제 BE 대상 유지보수 실행(#290, 설계서 §8.5·§8.6).

실제 BE 대상은 저장소의 정책 원본(`data/policies/`)과 그것을 적재·판정하는 BE다. 데모 판단 엔진
(`ai/demo-target`, `patcher.harness`)과 달리 규정 파일 단위의 Delta v2로 DATA 수정안만 만든다.

- 기준 커밋(요청의 `base_commit`, 없으면 저장소 HEAD)에서 읽은 저장소 사본만 쓴다. 실제 저장소
  작업 트리에는 쓰지 않는다. 대상 지문은 그 사본 전체의 해시다.
- 공식 출처 점검 입력(#291)은 먼저 `collect`(`patcher.official`)로 기준 커밋의 정책 원본 사본에 대고
  공식 출처를 수집·점검해 점검 결과를 만들고, 그다음은 점검 결과 입력과 같다.
- 점검 결과는 `delta_v2.deltas_from_check_result`로 Delta v2로 바꾸고, Delta v2 입력은 그대로 쓴다.
  delta마다 승인 판정(`core.admission.admit`, #340)을 한 번 받는다. 승인 판정이 시행일을 정하고
  (#325), 계약·의미 검사, 기준 커밋, 판정 엔진 capability를 본다. 시행일과 그 근거는 항목별 처리
  결과(`delta_results`의 `effective_date`)와 변경 보고서에 남고, 승인을 막지 않는다. 판정을 받은
  delta는 `delta_apply.apply_delta`로 검증한다(승인 가능이 아닌 delta는 적용하지 않고 사람 확인
  필요로 넘긴다).
- 검증 통과한 delta들을 하나의 DATA 수정안(diff 하나)으로 합친다. 둘 이상이면 합친 사본을 한 번 더
  검증한다. 검증 실패·사람 확인 필요 항목은 까닭과 함께 변경 보고서와 `delta_results`에 남긴다.
- 실제 BE 대상의 MVP 경로는 DATA와 ESCALATE다(#271 결정). 엔진에 없는 유형이 필요한 변경(CODE
  경로)은 사람 확인 필요로 끝난다.
- 연구 에이전트(#294, `researcher.agent`)는 요청이 켤 때만(`options.research`) 쓴다. 점검 결과에서
  Delta v2로 옮기지 못한 변경(CODE 경로 제외)·모델 분류 확인 항목과 의미 검사를 통과하지 못한
  Delta v2를 연구해, 코드 검사를 통과한 Delta v2가 나오면 그것을 같은 적용·검증 경로에 넣고, 아니면
  연구의 이유를 붙여 사람 확인 필요로 남긴다. 연구 기록은 `logs/research.json`에 남는다.
- 요청이 켜면(`options.assessment_impact`) 검증 통과한 수정안의 대표 입력 판정을 기준 정책과
  비교해 변경 보고서의 Shadow Impact Diff(`impact`)로 남긴다(#323, `patcher.simulation`). 판정은
  실제 BE 판단 엔진을 MySQL 없이 샌드박스에서 돌린 것이다. 검증 이미지가 없으면 비교하지 않고
  까닭을 남긴다. 연구 에이전트의 `simulate_assessment`도 같은 격리 판정 실행기를 쓴다.
- 사람이 쓴 실제 BE 대상 독립 정답(`be/tests/evaluation/ground_truth/backend/`, #296)이 있으면
  검증 통과한 수정안을 마지막에 그것으로 검사한다(ADR-0007). 같은 격리 판정 실행기로 기준 정책과
  수정안 정책을 판정해 기대와 비교하고, 수정안이 정답과 다르게 바꾼 판정이 하나라도 있으면 검증
  실패다. 기준 정책부터 정답과 달랐던 판정(기존 불일치)은 따로 알린다. 정답 파일은 실행을 시작할
  때 읽고, 형식이 틀리면 실행 오류다. 기대 판정은 모델과 샌드박스에 들어가지 않는다.
- 승인 가능은 운영 요청(`purpose: operation`)의 검증 통과 수정안뿐이다. 승인·반려와 반영은 기존
  HITL 승인 게이트가 맡는다(ADR-0001, ADR-0005).
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from checker.capabilities import CAPABILITIES_REF, Capabilities
from checker.pipeline import now_utc
from checker.sampling import mark_dismissed_samples, sample_size_from
from checker.store import SnapshotStore
from core.admission import CODE, CODE_REASON, STALE, Admission, admit
from core.delta_apply import DataProposal, apply_delta, unified_diff, validate_overlay
from core.delta_v2 import deltas_from_check_result
from core.patch_apply import (
    PatchConflict,
    PatchError,
    apply_patch,
    data_patch_paths,
    validate_data_patch,
)
from core.runner import SimulationError, ValidationResult, repo_snapshot
from core.target import DATA_DIR, REPO
from llm.client import LlmClient, merge_usage
from patcher.logic_gap import MAX_ITEMS as MAX_GAP_ITEMS
from patcher.logic_gap import GapAnalyzer
from patcher.logic_plan import CODE as PLAN_CODE
from patcher.logic_plan import DATA as PLAN_DATA
from patcher.logic_plan import LogicPlan, LogicPlanner
from patcher.simulation import (
    RepoSimulator,
    SimulatorFactory,
    impact_rows,
    representative_fixtures,
)
from patcher.state import AgentState
from patcher.truth import backend_notes, check_backend_truth, passed
from researcher.agent import Researcher, ResearchItem, ResearchOutcome

TARGET_DISPLAY = "."  # 결과에 적는 실제 BE 대상의 위치(저장소 루트)


def fingerprint(files: dict[str, bytes]) -> str:
    """저장소 사본 전체의 해시."""
    digest = hashlib.sha256()
    for path, content in sorted(files.items()):
        digest.update(path.encode() + b"\0" + hashlib.sha256(content).digest())
    return digest.hexdigest()


# 기준 커밋의 정책 원본 사본(data/policies 폴더) → (점검 결과, 비교한 원문 스냅샷)
Collect = Callable[[Path], tuple[dict, list[dict]]]
CHECK_RESULT_LOG = "logs/check-result.json"  # 공식 출처 점검 입력이 만든 점검 결과
RESEARCH_LOG = "logs/research.json"  # 연구 에이전트의 항목별 기록
# 기준 커밋 → 그 커밋을 읽는 연구 에이전트(요청이 연구를 켰을 때만)
ResearchFactory = Callable[[str], Researcher]
# 실제 BE 대상 독립 정답을 읽는다(`patcher.truth.load_backend_truth`). 없으면 None, 형식이 틀리면
# ValueError
AnswerKey = Callable[[], dict | None]


@contextmanager
def policy_copy(base: dict[str, bytes]) -> Iterator[Path]:
    """저장소 사본의 정책 원본을 임시 폴더에 풀어 그 data/policies 폴더를 준다."""
    with tempfile.TemporaryDirectory(prefix="yakgwa-policy-") as tmp:
        for path, content in base.items():
            if path.startswith(f"{DATA_DIR}/") or path == CAPABILITIES_REF:
                out = Path(tmp) / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
        root = Path(tmp) / DATA_DIR
        root.mkdir(parents=True, exist_ok=True)
        yield root


class RunError(Exception):
    """실행 오류(기준 커밋을 찾지 못함 등). 실행 결과가 아니며 실행 API는 ERROR로 끝낸다."""


def resolve_commit(root: Path, revision: str) -> str:
    try:
        return subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--verify", f"{revision}^{{commit}}"],
            capture_output=True,
            text=True,
            check=True,
            timeout=30,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise RunError(f"기준 커밋 {revision}을 찾지 못했다") from exc


class _Counting:
    """검증 샌드박스를 부른 횟수와 시각을 남긴다."""

    def __init__(self, validator: Any) -> None:
        self.validator = validator
        self.calls: list[tuple[str, str, ValidationResult]] = []

    def validate(self, files, format_paths=()):
        started = now_utc()
        result, formatted = self.validator.validate(files, format_paths)
        self.calls.append((started, now_utc(), result))
        return result, formatted


def _item(
    item_id: str,
    status: str,
    route: str,
    reasons: list[str],
    *,
    target_rule_id: str | None = None,
    proposal: DataProposal | None = None,
    delta: dict | None = None,
) -> dict:
    return {
        "id": item_id,
        "target_rule_id": target_rule_id,
        "status": status,
        "route": route,
        "reasons": reasons,
        "effective_date": effective_date(delta),
        "changed_files": sorted(proposal.files) if proposal else [],
        "diff": proposal.diff if proposal else "",
        "validation": proposal.validation.as_dict() if proposal and proposal.validation else None,
    }


def effective_date(delta: dict | None) -> dict | None:
    """항목별 처리 결과와 승인 화면에 싣는 Delta v2의 시행일과 그 근거(#325)."""
    if not isinstance(delta, dict) or "effectiveDateStatus" not in delta:
        return None
    return {
        "date": delta.get("effectiveDate"),
        "status": delta.get("effectiveDateStatus"),
        "reason": delta.get("effectiveDateReason"),
    }


class BackendHarness:
    """실제 BE 대상 유지보수 실행 하나를 맡는다."""

    def __init__(
        self,
        validator: Any,
        store: SnapshotStore,
        root: Path = REPO,
        on_stage: Callable[[str, str], None] | None = None,
        log: Callable[[str], None] = print,
        simulator_for: SimulatorFactory | None = None,
        answer_key: AnswerKey | None = None,
    ) -> None:
        self.validator = validator
        self.store = store
        self.root = root
        self.on_stage = on_stage or (lambda stage, message: None)
        self.log = log
        # 기준 커밋의 저장소 사본 → 격리 판정 실행기(#323). 없으면 판정 비교를 하지 않는다
        self.simulator_for = simulator_for
        # 사람이 쓴 독립 정답(#296). 없으면(None) 독립 정답 평가를 하지 않는다
        self.answer_key = answer_key

    def propose(
        self,
        goal: str,
        *,
        run_id: str,
        purpose: str,
        check_result: dict | None = None,
        deltas: list[dict] | None = None,
        collect: Collect | None = None,
        base_commit: str | None = None,
        base_release: str | None = None,
        research: ResearchFactory | None = None,
        assessment_impact: bool = False,
    ) -> tuple[AgentState, str]:
        """수정안을 만들고 검증한다. (실행 상태, 합친 수정안의 diff)

        collect를 주면(공식 출처 점검 입력) 먼저 그것으로 점검 결과를 만든다. 만든 점검 결과는
        실행 폴더의 logs/check-result.json에, 비교한 원문 스냅샷은 `state.snapshots`에 남는다.
        assessment_impact면 검증 통과한 수정안의 대표 입력 판정을 기준 정책과 비교해
        `state.impact`에 남긴다. 독립 정답이 있으면 검증 통과한 수정안을 마지막에 그것으로
        검사해 `state.ground_truth`에 남긴다.
        """
        started = time.monotonic()
        commit = resolve_commit(self.root, base_commit or "HEAD")
        truth = self._load_answer_key()
        base = repo_snapshot(self.root, commit)
        state = self._state(goal, run_id, purpose, commit, base, base_release)
        sample_size = 0
        if collect is not None:
            try:  # 수집과 모델 호출 비용을 쓰기 전에 설정이 틀렸는지 먼저 본다
                sample_size = sample_size_from(os.environ)
            except ValueError as exc:
                raise RunError(str(exc)) from exc
        counting = _Counting(self.validator)
        patch = ""
        try:
            if collect is not None:
                with policy_copy(base) as policy_root:
                    collected = collect(policy_root)
                check_result, state.snapshots = collected[0], collected[1]
                # 점검 내역은 있으면 남기는 부가 산출물이다(없어도 실행 결과는 같다)
                state.source_checks = collected[2] if len(collected) > 2 else None
                # 걸러진 구간의 확인용 표본: 표시만 하고 검토 항목·실행 결과는 바꾸지 않는다(#369)
                mark_dismissed_samples(check_result, run_id, sample_size)
                text = json.dumps(check_result, ensure_ascii=False, indent=1) + "\n"
                state.logs[CHECK_RESULT_LOG] = text
            wanted = research is not None or assessment_impact or truth is not None
            simulator, unavailable = self._simulator(base) if wanted else (None, None)
            if unavailable and assessment_impact:
                state.notes.append(f"대표 입력 판정 비교를 하지 못했다: {unavailable}")
            researcher = None
            if research:
                made = research(commit)
                if simulator is not None and made.ctx.simulator is None:
                    made.ctx.simulator = simulator  # simulate_assessment가 실제 판정을 비교한다
                researcher = _Research(made, self.on_stage)
            try:
                patch = self._run(state, base, commit, counting, check_result, deltas, researcher)
            finally:
                if researcher is not None and researcher.records:
                    text = json.dumps(researcher.records, ensure_ascii=False, indent=1) + "\n"
                    state.logs[RESEARCH_LOG] = text
            # 비용(수정안과 변경 보고서의 llm_usage)은 이 실행이 부른 모델만 센다: 만든 점검 결과의
            # 사용량과 연구 에이전트 모델의 사용량(점검기와 다른 클라이언트다, api.worker).
            # 입력으로 받은 점검 결과의 사용량은 그 점검의 비용이라 세지 않는다
            checked = check_result.get("llm_usage") if collect is not None else None
            researched = researcher.usage() if researcher is not None else None
            state.llm_usage = merge_usage(checked, researched)
            if assessment_impact and simulator is not None and state.status == "VALIDATED":
                self._assessment_impact(state, base, simulator)
            if truth is not None and state.status == "VALIDATED":
                self._ground_truth(state, base, truth, simulator, unavailable)
        finally:
            self._finalize(state, purpose, counting, started)
        return state, patch

    @staticmethod
    def _finalize(state: AgentState, purpose: str, counting: _Counting, started: float) -> None:
        state.approvable = state.status == "VALIDATED" and purpose == "operation"
        if state.status == "VALIDATED" and purpose != "operation":
            state.notes.append("시연 요청의 수정안이라 승인할 수 없다(운영 요청만 승인 가능)")
        state.runner_runs = len(counting.calls)
        state.seconds = round(time.monotonic() - started, 1)

    @staticmethod
    def _record_attempt(
        state: AgentState,
        started_at: str,
        finished_at: str,
        result: ValidationResult,
        **extra,
    ) -> None:
        state.add_validation_attempt(
            "SANDBOX",
            started_at,
            finished_at,
            result.ok,
            {**result.as_dict(), "output": result.output},
            **extra,
        )

    def _run_sandbox(
        self,
        state: AgentState,
        base: dict[str, bytes],
        files: dict[str, bytes | None],
        validator: _Counting,
    ) -> tuple[ValidationResult, dict[str, bytes | None]]:
        result, updated = validate_overlay(base, files, validator)
        started_at, finished_at, _ = validator.calls[-1]
        self._record_attempt(state, started_at, finished_at, result)
        state.validation = result.as_dict()
        return result, updated

    def _state(
        self,
        goal: str,
        run_id: str,
        purpose: str,
        commit: str,
        base: dict[str, bytes],
        base_release: str | None,
    ) -> AgentState:
        return AgentState(
            run_id=run_id,
            goal=goal,
            target=TARGET_DISPLAY,
            created_at=now_utc(),
            base_fingerprint=fingerprint(base),
            deltas=[],
            routes={},
            base_commit=commit,
            base_release=base_release,
            target_kind="backend",
            purpose=purpose,
        )

    def revalidate(
        self,
        goal: str,
        *,
        run_id: str,
        purpose: str,
        patch: str,
        base_commit: str,
        base_release: str | None = None,
        assessment_impact: bool = False,
    ) -> tuple[AgentState, str]:
        """이전 수정안의 diff를 새 기준 커밋에 적용해 모델 없이 다시 검증한다(#190).

        diff가 깨끗이 적용되면 바뀐 파일을 샌드박스에서 검증해 새 기준 커밋과 새 수정안 해시를 가진
        수정안을 낸다. 적용되지 않으면 사람 확인 필요로 끝나고 까닭에 충돌한 파일이 적힌다.
        독립 정답이 있으면 새 기준에서 검증 통과한 수정안도 `propose`와 같이 마지막에 그것으로
        검사한다(#296). 모델을 부르지 않는다(연구 에이전트도 쓰지 않는다). 돌려주는 값은
        (실행 상태, 새 diff)다.
        """
        started = time.monotonic()
        commit = resolve_commit(self.root, base_commit)
        trusted_head = resolve_commit(self.root, "HEAD")
        ancestry = subprocess.run(
            ["git", "-C", str(self.root), "merge-base", "--is-ancestor", commit, trusted_head],
            capture_output=True,
            check=False,
            timeout=30,
        )
        if ancestry.returncode != 0:
            raise RunError("재검증 기준 커밋은 서비스가 체크아웃한 커밋의 이력에 있어야 한다")
        truth = self._load_answer_key()
        base = repo_snapshot(self.root, commit)
        state = self._state(goal, run_id, purpose, commit, base, base_release)
        counting = _Counting(self.validator)
        new_patch = ""
        try:
            self.on_stage(
                "DATA_PATCH", f"이전 수정안의 diff를 새 기준 커밋 {commit[:12]}에 적용한다"
            )
            try:
                paths = data_patch_paths(patch)
                entries = subprocess.run(
                    ["git", "-C", str(self.root), "ls-tree", "-r", "-z", commit, "--", *paths],
                    capture_output=True,
                    check=True,
                    timeout=30,
                ).stdout
                if any(
                    not entry.startswith(b"100644 blob ") for entry in entries.split(b"\0") if entry
                ):
                    raise PatchError("기준 커밋의 일반 정책 파일만 재검증할 수 있다")
                files = apply_patch(base, patch)
                validate_data_patch(base, files)
            except PatchError as exc:
                raise RunError(str(exc)) from exc
            except PatchConflict as exc:
                reason = (
                    f"diff가 새 기준 커밋에 적용되지 않는다. 충돌한 파일: {', '.join(exc.files)}"
                )
                if exc.detail:
                    state.notes.append(exc.detail)
                self._escalate_revalidation(state, reason)
                return state, ""
            previous_hash = hashlib.sha256(patch.encode("utf-8")).hexdigest()
            state.notes.append(f"재검증한 이전 diff의 SHA-256: {previous_hash}")
            new_patch = self._validate_revalidated(state, base, files, counting)
            if state.status == "VALIDATED" and (assessment_impact or truth is not None):
                simulator, unavailable = self._simulator(base)
                if unavailable and assessment_impact:
                    state.notes.append(f"대표 입력 판정 비교를 하지 못했다: {unavailable}")
                if assessment_impact and simulator is not None:
                    self._assessment_impact(state, base, simulator)
                if truth is not None:
                    self._ground_truth(state, base, truth, simulator, unavailable)
        finally:
            self._finalize(state, purpose, counting, started)
        return state, new_patch

    @staticmethod
    def _escalate_revalidation(state: AgentState, reason: str) -> None:
        state.status = "ESCALATED"
        state.delta_results.append(_item("revalidation", "ESCALATED", "ESCALATE", [reason]))
        state.routes = {"revalidation": {"kind": "ESCALATE", "reason": reason}}
        state.escalations = [{"delta": "revalidation", "reason": reason, "retryable": False}]

    def _validate_revalidated(
        self,
        state: AgentState,
        base: dict[str, bytes],
        files: dict[str, bytes | None],
        counting: _Counting,
    ) -> str:
        """새 기준에 적용된 파일을 검증해 상태를 채우고 새 diff를 돌려준다."""
        problem = getattr(self.validator, "problem", None)
        if problem is not None and problem():
            state.run_error = f"검증할 수 없음: {problem()}"
            state.notes.append(state.run_error)
            return ""
        self.on_stage("VALIDATING", "새 기준 커밋에 적용한 수정안을 샌드박스에서 검증한다")
        result, files = self._run_sandbox(state, base, files, counting)
        state.status = "VALIDATED" if result.ok else "FAILED"
        reasons = [] if result.ok else [x for x in result.feedback().splitlines() if x]
        diff = unified_diff(base, files)
        state.files = {p: c.decode("utf-8") for p, c in sorted(files.items()) if c is not None}
        state.deleted_files = sorted(p for p, c in files.items() if c is None)
        if result.ok:
            state.actions.append(f"이전 수정안 재검증: {', '.join(sorted(files))}")
        state.delta_results.append(
            {
                **_item("revalidation", state.status, "DATA", reasons),
                "changed_files": sorted(files),
                "diff": diff,
                "validation": result.as_dict(),
            }
        )
        state.routes = {
            "revalidation": {"kind": "DATA", "reason": "; ".join(reasons) or "검증 통과"}
        }
        return diff

    def _load_answer_key(self) -> dict | None:
        """사람이 쓴 독립 정답을 읽는다(#296). 없으면 None, 형식이 틀리면 실행 오류다.

        수집·모델 호출·샌드박스 검증에 비용을 쓰기 전에 부른다.
        """
        if self.answer_key is None:
            return None
        try:
            return self.answer_key()
        except ValueError as exc:
            raise RunError(str(exc)) from exc

    def _simulator(self, base: dict[str, bytes]) -> tuple[RepoSimulator | None, str | None]:
        """기준 커밋의 판단 엔진으로 판정하는 격리 판정 실행기. (실행기, 쓸 수 없으면 그 까닭)"""
        if self.simulator_for is None:
            return None, "격리 판정 실행기가 없다"
        simulator = self.simulator_for(base)
        why = simulator.problem()
        return (None, why) if why else (simulator, None)

    @staticmethod
    def _candidate(base: dict[str, bytes], state: AgentState) -> dict[str, bytes]:
        """기준 커밋의 사본에 수정안을 반영한 사본."""
        candidate = {**base, **{p: c.encode("utf-8") for p, c in state.files.items()}}
        for path in state.deleted_files:
            candidate.pop(path, None)
        return candidate

    def _assessment_impact(
        self, state: AgentState, base: dict[str, bytes], simulator: RepoSimulator
    ) -> None:
        """검증 통과한 수정안의 대표 입력 판정을 기준 정책과 비교한다(Shadow Impact Diff)."""
        candidate = self._candidate(base, state)
        changed = set(state.files) | set(state.deleted_files)
        fixtures, labels = representative_fixtures(base, candidate, changed)
        if not fixtures:
            state.notes.append(
                "대표 입력 판정 비교를 하지 못했다: 대표 입력으로 쓸 검토 품목이 없다"
            )
            return
        self.on_stage(
            "VALIDATING", f"대표 입력 {len(fixtures)}개를 기준·수정안 정책으로 판정해 비교한다"
        )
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

    def _ground_truth(
        self,
        state: AgentState,
        base: dict[str, bytes],
        truth: dict,
        simulator: RepoSimulator | None,
        unavailable: str | None,
    ) -> None:
        """검증 통과한 수정안을 사람이 쓴 독립 정답으로 마지막에 검사한다(#296, ADR-0007).

        틀린 사례가 있거나 검사를 하지 못하면 실행 결과는 검증 실패(FAILED)이고, 그래서 승인
        가능(`approvable`)도 거짓이 된다(`_finalize`). 검사 기록은 검증 시도(`GROUND_TRUTH`)로
        남는다.
        """
        cases = len(truth["cases"])
        self.on_stage("EVALUATING", f"독립 정답 {cases}건으로 평가한다")
        started_at = now_utc()
        if simulator is None:
            result = {
                "source": truth["source"],
                "error": unavailable or "격리 판정 실행기가 없다",
                "total": cases,
                "failed": cases,
            }
        else:
            result = check_backend_truth(simulator, base, self._candidate(base, state), truth)
        ok = passed(result)
        state.ground_truth = result
        state.add_validation_attempt("GROUND_TRUTH", started_at, now_utc(), ok, result)
        state.notes += backend_notes(result)
        if not ok:
            state.status = "FAILED"

    def _items_from_check_result(
        self,
        report: dict,
        base: dict[str, bytes],
        commit: str,
        state: AgentState,
        researcher: _Research | None = None,
    ) -> list[Admission]:
        """점검 결과 → 승인 판정을 받은 Delta v2. 바꾸지 못한 변경은 사람 확인 필요 항목이 된다."""
        # 표준 로직 유형 단위로 갈래를 먼저 정한다(#462). 데이터 수정이 아니면 Delta로 안 바꾼다
        plans = LogicPlanner(base).plan(report)
        state.logic_plans = [plan.as_dict() for plan in plans.values()]
        changes = report.get("changes") or []
        kept = [
            i
            for i in range(len(changes))
            if plans.get(_change_id(i), _DATA_PLAN).branch == PLAN_DATA
        ]
        conversion = deltas_from_check_result(
            {**report, "changes": [changes[i] for i in kept]},
            base=base,
            store=self.store,
            base_commit=commit,
        )
        for escalation in conversion.escalations:
            escalation.change = kept[escalation.change]  # 걸러내기 전 순번으로 되돌린다
        gaps: list[tuple[str, dict, list[str]]] = []  # 코드 변경 요청의 타당성을 가릴 항목
        for i in range(len(changes)):
            plan = plans.get(_change_id(i))
            if plan is not None and plan.branch != PLAN_DATA:
                change = changes[i]
                rule_id = change.get("rule_id") or (change.get("rule") or {}).get("rule_id")
                if plan.branch == PLAN_CODE:
                    gaps.append((plan.item, change, plan.reasons))
                state.delta_results.append(
                    _item(
                        plan.item,
                        "ESCALATED",
                        "CODE" if plan.branch == PLAN_CODE else "ESCALATE",
                        [*([CODE_REASON] if plan.branch == PLAN_CODE else []), *plan.reasons],
                        target_rule_id=rule_id,
                    )
                )
        # 점검 결과의 조건 유형이 엔진에 없으면 CODE 경로다(delta의 판단은 승인 판정이 한다)
        known = set(Capabilities.from_files(base).rule_types)
        for escalation in conversion.escalations:
            change = changes[escalation.change]
            condition = (change.get("rule") or {}).get("condition_type")
            code = change.get("op") == "ADD" and condition and condition not in known
            reasons = [CODE_REASON, escalation.reason] if code else [escalation.reason]
            item_id = f"check_result/changes/{escalation.change}"
            if code:
                gaps.append((item_id, change, [escalation.reason]))
            if researcher is not None and not code:
                target = (
                    _regulation_of(escalation.rule_id, base) if change.get("op") != "ADD" else None
                )
                found = researcher.run(ResearchItem(item_id, reasons, change, target), conversion)
                if found is not None:
                    reasons = found
                else:
                    continue
            state.delta_results.append(
                _item(
                    item_id,
                    "ESCALATED",
                    "CODE" if code else "ESCALATE",
                    reasons,
                    target_rule_id=escalation.rule_id,
                )
            )
        for i, item in enumerate(report.get("needs_review") or []):
            llm = item.get("llm") or {}
            what = llm.get("summary_ko") or item.get("note") or item.get("reason") or ""
            reason = "모델 분류를 사람이 확인해야 하는 변경 후보"
            reasons = [f"{reason}: {what}".rstrip(": ")]
            if (note := item.get("note")) and note != what:
                reasons.append(note)
            if reason := item.get("llm_status"):
                reasons.append(reason)
            item_id = f"check_result/needs_review/{i}"
            code = (
                item.get("type") == "NEW_CONDITION_TYPE"
                and item.get("reason") == "LLM_NEW_CONDITION"
            )
            plan = plans.get(item_id)
            planned = plan is not None and plan.branch != PLAN_DATA
            if planned:  # 표준 로직 유형 단위의 판단: 해석 결정·코드 수정·근거 없음
                code = code or plan.branch == PLAN_CODE
                reasons = [*plan.reasons, *reasons]
            if code:
                reasons.insert(0, CODE_REASON)
                gaps.append((item_id, item, reasons[1:]))
            must_review = (
                code
                or planned
                or item.get("reason")
                in {
                    "INCOMPLETE_POLICY_COMPARISON",
                    "EXISTING_POLICY_COMPARISON",
                }
            )
            if researcher is not None and not must_review:
                target = _regulation_of(item.get("rule_id"), base)
                found = researcher.run(ResearchItem(item_id, reasons, item, target), conversion)
                if found is None:
                    continue
                reasons = found
            state.delta_results.append(
                _item(
                    item_id,
                    "ESCALATED",
                    "CODE" if code else "ESCALATE",
                    reasons,
                    target_rule_id=item.get("rule_id"),
                )
            )
        for i, alert in enumerate(report.get("source_alerts") or []):
            detail = f"{alert.get('type', '')}: {alert.get('detail', '')}".strip(": ")
            state.delta_results.append(
                _item(
                    f"check_result/source_alerts/{i}",
                    "ESCALATED",
                    "ESCALATE",
                    [f"공식 출처 {alert.get('source_id')}를 확인하지 못했다({detail})"],
                )
            )
        for i, _ in enumerate(report.get("llm_dismissed") or []):
            state.delta_results.append(
                _item(
                    f"check_result/llm_dismissed/{i}",
                    "NO_CHANGE",
                    "NONE",
                    ["모델이 규정 의미 변화가 없다고 본 변경"],
                )
            )
        if researcher is not None and gaps:
            self._analyze_code_changes(state, base, gaps, researcher)
        # 연구가 낸 delta(conversion.deltas에 더해짐)는 아직 승인 판정을 받지 않았다
        judged = {id(a.delta): a for a in conversion.admissions.values()}
        return [
            judged.get(id(d)) or admit(d, self.store, base, commit=commit)
            for d in conversion.deltas
        ]

    def _analyze_code_changes(
        self,
        state: AgentState,
        base: dict[str, bytes],
        gaps: list[tuple[str, dict, list[str]]],
        researcher: _Research,
    ) -> None:
        """코드 변경(CODE)으로 간 항목이 기존 표준 로직 유형으로 정말 처리되지 않는지 가린다.

        코드를 쓰지는 않는다. 타당한 요청(`VALID`)과 근거는 `code-change-requests.json`에 남고,
        항목의 처리 결과는 그대로 사람 확인 필요(CODE)이며 까닭 한 줄만 더한다.
        """
        analyzer = GapAnalyzer(base, researcher.researcher.model)
        if not analyzer.enabled:
            return
        results = {item["id"]: item for item in state.delta_results}
        if len(gaps) > MAX_GAP_ITEMS:
            skipped = len(gaps) - MAX_GAP_ITEMS
            state.notes.append(
                f"코드 변경 요청 분석은 {MAX_GAP_ITEMS}개까지만 한다(나머지 {skipped}개는 건너뜀)"
            )
        for item_id, data, reasons in gaps[:MAX_GAP_ITEMS]:
            self.on_stage("RESEARCHING", f"{item_id}의 코드 변경 요청이 타당한지 가린다")
            request = analyzer.analyze(item_id, data, reasons)
            state.code_change_requests.append(request.as_dict())
            if item_id in results:
                results[item_id]["reasons"].append(request.reason())

    def _run(
        self,
        state: AgentState,
        base: dict[str, bytes],
        commit: str,
        validator: _Counting,
        check_result: dict | None,
        deltas: list[dict] | None,
        researcher: _Research | None = None,
    ) -> str:
        self.on_stage(
            "ROUTING", f"실제 BE 대상(기준 커밋 {commit[:12]})의 변경을 Delta v2로 정리한다"
        )
        if check_result is not None:
            admissions = self._items_from_check_result(
                check_result, base, commit, state, researcher
            )
        else:
            admissions = [admit(delta, self.store, base, commit=commit) for delta in deltas or []]
        if researcher is not None:
            admissions = self._research_invalid(admissions, base, commit, state, researcher)
        state.regulation_deltas = [admission.delta for admission in admissions]
        applicable = []
        for admission in admissions:
            # 기준 커밋이 다르거나 엔진에 없는 유형이 필요한 delta는 적용하지 않는다
            if admission.verdict in (STALE, CODE):
                delta = admission.delta
                state.delta_results.append(
                    _item(
                        admission.delta_id,
                        "ESCALATED",
                        "CODE" if admission.verdict == CODE else "ESCALATE",
                        admission.reasons,
                        target_rule_id=delta.get("targetRuleId"),
                        delta=delta,
                    )
                )
                continue
            applicable.append(admission)

        # 샌드박스가 없으면 실행 오류다. 적용하지 않을(승인 가능이 아닌) delta만 있으면 보지 않는다
        problem = getattr(self.validator, "problem", None)
        sandboxed = any(admission.approvable for admission in applicable)
        if sandboxed and problem is not None and problem():
            state.run_error = f"검증할 수 없음: {problem()}"
            state.notes.append(state.run_error)
            return ""

        proposals: list[DataProposal] = []
        if applicable:
            self.on_stage(
                "DATA_PATCH", f"정책 원본에 Delta v2를 적용하고 검증한다({len(applicable)}건)"
            )
        for admission in applicable:
            delta = admission.delta
            calls = len(validator.calls)
            proposal = apply_delta(admission, validator=validator)
            self.log(f"{proposal.delta_id}: {proposal.status} {'; '.join(proposal.reasons)}")
            for started_at, finished_at, result in validator.calls[calls:]:
                self._record_attempt(
                    state, started_at, finished_at, result, delta=proposal.delta_id
                )
            route = "ESCALATE" if proposal.status == "ESCALATED" else "DATA"
            state.delta_results.append(
                _item(
                    proposal.delta_id,
                    proposal.status,
                    route,
                    proposal.reasons,
                    target_rule_id=delta.get("targetRuleId"),
                    proposal=proposal,
                    delta=delta,
                )
            )
            proposals.append(proposal)

        validated = self._without_overlaps([p for p in proposals if p.status == "VALIDATED"], state)
        failed = [p for p in proposals if p.status == "FAILED"]
        chosen = validated or failed
        files: dict[str, bytes | None] = {}
        for proposal in chosen:
            files.update(proposal.files)
        status = "VALIDATED" if validated else "FAILED" if failed else None
        if validated:
            state.actions += [
                f"{p.delta_id} 데이터: {', '.join(sorted(p.files))}" for p in validated
            ]
        if len(validated) > 1:
            status = self._validate_together(state, base, files, validator)
        elif chosen and chosen[0].validation is not None:
            state.validation = chosen[0].validation.as_dict()

        state.files = {p: c.decode("utf-8") for p, c in sorted(files.items()) if c is not None}
        state.deleted_files = sorted(p for p, c in files.items() if c is None)
        if status is None:
            escalated = any(item["status"] == "ESCALATED" for item in state.delta_results)
            state.status = "ESCALATED" if escalated else "NO_CHANGE"
        else:
            state.status = status
        state.routes = {
            item["id"]: {"kind": item["route"], "reason": "; ".join(item["reasons"]) or "검증 통과"}
            for item in state.delta_results
        }
        state.escalations = [
            {"delta": item["id"], "reason": "; ".join(item["reasons"]), "retryable": False}
            for item in state.delta_results
            if item["status"] == "ESCALATED"
        ]
        left = [item["id"] for item in state.delta_results if item["status"] == "FAILED"]
        if validated and left:
            state.notes.append(
                f"검증 실패한 항목({', '.join(left)})은 수정안에 넣지 않았다"
                "(변경 보고서의 까닭을 본다)"
            )
        _link_plans(state)
        return unified_diff(base, files) if files else ""

    def _research_invalid(
        self,
        admissions: list[Admission],
        base: dict[str, bytes],
        commit: str,
        state: AgentState,
        researcher: _Research,
    ) -> list[Admission]:
        """계약·의미 검사 오류가 있는 Delta v2를 연구해 연구가 낸 delta로 바꾸거나 사람 확인."""
        kept = []
        taken = {admission.delta_id for admission in admissions}
        for admission in admissions:
            if not admission.errors:
                kept.append(admission)
                continue
            delta = admission.delta
            delta_id = admission.delta_id
            target = delta.get("targetRuleId") if delta.get("op") != "ADD" else None
            reasons = [f"Delta v2 검사 실패: {error}" for error in admission.errors]
            item = ResearchItem(
                delta_id, reasons, delta, target if isinstance(target, str) else None
            )
            outcome = researcher.research(item)
            if outcome.status == "PROPOSED":
                adopted = researcher.adopt(outcome, taken)
                kept.append(admit(adopted, self.store, base, commit=commit))
                continue
            state.delta_results.append(
                _item(
                    delta_id,
                    "ESCALATED",
                    "ESCALATE",
                    [*reasons, *researcher.reasons(outcome)],
                    target_rule_id=target if isinstance(target, str) else None,
                    delta=delta,
                )
            )
        return kept

    def _without_overlaps(self, validated: list[DataProposal], state: AgentState):
        """같은 파일을 바꾸는 검증 통과 항목이 겹치면 뒤의 것을 사람 확인 필요로 돌린다."""
        kept, seen = [], set()
        for proposal in validated:
            overlap = seen & set(proposal.files)
            if overlap:
                item = next(i for i in state.delta_results if i["id"] == proposal.delta_id)
                item.update(
                    status="ESCALATED",
                    route="ESCALATE",
                    reasons=[f"앞의 항목과 같은 파일을 바꾼다: {', '.join(sorted(overlap))}"],
                )
                continue
            seen |= set(proposal.files)
            kept.append(proposal)
        return kept

    def _validate_together(
        self,
        state: AgentState,
        base: dict[str, bytes],
        files: dict[str, bytes | None],
        validator: _Counting,
    ) -> str:
        """검증 통과한 항목들을 합친 사본을 한 번 더 검증한다(합쳐서 깨지는지)."""
        self.on_stage("VALIDATING", "합친 DATA 수정안을 샌드박스에서 검증한다")
        result, updated = self._run_sandbox(state, base, files, validator)
        files.update(updated)
        if result.ok:
            return "VALIDATED"
        state.notes.append(f"합친 수정안의 검증 실패:\n{result.feedback()}")
        return "FAILED"


def _change_id(index: int) -> str:
    return f"check_result/changes/{index}"


_DATA_PLAN = LogicPlan(
    "", PLAN_DATA
)  # 계획이 없는 변경(일본 규정과 이어지지 않음)은 기존 경로를 탄다


def _link_plans(state: AgentState) -> None:
    """데이터 수정안이 된 Delta를 그 계획에 잇는다(수정안 본문의 바뀐 규칙과 근거 인용)."""
    validated = {i["id"]: i for i in state.delta_results if i["status"] == "VALIDATED"}
    groups = {
        d["id"]: d.get("targetGroupId") for d in state.regulation_deltas if isinstance(d, dict)
    }
    for plan in state.logic_plans:
        if plan["branch"] != PLAN_DATA:
            continue
        for delta_id, item in validated.items():
            by_rule = item["target_rule_id"] in plan["regulation_ids"]
            by_group = groups.get(delta_id) in plan["groups"]
            if (by_rule or by_group) and delta_id not in plan["delta_ids"]:
                plan["delta_ids"].append(delta_id)


def _regulation_of(rule_id: str | None, base: dict[str, bytes]) -> str | None:
    """점검 결과의 rule_id(`<규정 ID>:<성분>`)가 가리키는 기준 커밋의 규정 ID(없으면 None)."""
    regulation = str(rule_id or "").partition(":")[0]
    if not regulation:
        return None
    suffix = f"/{regulation}.json"
    found = any(p.startswith("data/policies/regulations/") and p.endswith(suffix) for p in base)
    return regulation if found else None


class _Research:
    """유지보수 실행 하나의 연구 에이전트 호출과 기록."""

    def __init__(self, researcher: Researcher, on_stage: Callable[[str, str], None]) -> None:
        self.researcher = researcher
        self.on_stage = on_stage
        self.records: list[dict] = []

    def research(self, item: ResearchItem) -> ResearchOutcome:
        self.on_stage("RESEARCHING", f"연구 에이전트가 {item.id}의 근거를 찾는다")
        outcome = self.researcher.research(item)
        self.records.append(outcome.as_dict())
        return outcome

    def usage(self) -> dict | None:
        """연구 에이전트 모델의 사용량. 모델이 LlmClient가 아니면(LLM 없음, 시험 대역) None."""
        model = self.researcher.model
        return model.usage.as_dict(model.budgets) if isinstance(model, LlmClient) else None

    def adopt(self, outcome: ResearchOutcome, taken: set[str]) -> dict:
        """연구가 낸 delta를 실행에 넣는다. ID가 겹치면 연구 순번을 붙여 나눈다."""
        delta = dict(outcome.delta or {})
        if str(delta.get("id")) in taken:
            delta["id"] = f"{delta.get('id')}-research-{len(self.records)}"
        return delta

    @staticmethod
    def reasons(outcome: ResearchOutcome) -> list[str]:
        out = [f"연구 에이전트: {reason}" for reason in outcome.reasons]
        out += [f"필요한 정보: {info}" for info in outcome.missing_info]
        return out

    def run(self, item: ResearchItem, conversion) -> list[str] | None:
        """점검 결과 항목을 연구한다. delta가 나오면 conversion에 넣고 None, 아니면 남길 이유."""
        outcome = self.research(item)
        if outcome.status == "PROPOSED":
            taken = {str(d.get("id")) for d in conversion.deltas}
            conversion.deltas.append(self.adopt(outcome, taken))
            return None
        return [*item.reasons, *self.reasons(outcome)]
