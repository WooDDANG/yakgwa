"""실제 BE 대상 유지보수 실행(#290, 설계서 §8.5·§8.6).

실제 BE 대상은 저장소의 정책 원본(`data/policies/`)과 그것을 적재·판정하는 BE다. 데모 판단 엔진
(`ai/demo-target`, `patcher.harness`)과 달리 규정 파일 단위의 Delta v2로 DATA 수정안만 만든다.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from checker.pipeline import now_utc
from checker.sampling import mark_dismissed_samples, sample_size_from
from checker.store import SnapshotStore
from core.admission import CODE, STALE, admit
from core.delta_apply import DataProposal, apply_delta, unified_diff, validate_overlay
from core.delta_v3 import verify_converted
from core.patch_apply import (
    PatchConflict,
    PatchError,
    apply_patch,
    data_patch_paths,
    validate_data_patch,
)
from core.runner import ValidationResult, repo_snapshot
from core.target import REPO
from llm.client import merge_usage
from patcher.backend_eval import (
    build_simulator,
    candidate_snapshot,
    evaluate_assessment_impact,
    evaluate_ground_truth,
    load_answer_key,
)
from patcher.backend_helpers import (
    CHECK_RESULT_LOG,
    RESEARCH_LOG,
    TARGET_DISPLAY,
    AnswerKey,
    Collect,
    ResearchFactory,
    RunError,
    _Counting,
    _item,
    _link_plans,
    effective_date,
    fingerprint,
    policy_copy,
    resolve_commit,
)
from patcher.backend_research import (
    _Research,
    items_from_check_result,
    research_invalid_admissions,
)
from patcher.simulation import RepoSimulator, SimulatorFactory
from patcher.state import AgentState

__all__ = [
    "CHECK_RESULT_LOG",
    "RESEARCH_LOG",
    "TARGET_DISPLAY",
    "AnswerKey",
    "BackendHarness",
    "Collect",
    "ResearchFactory",
    "RunError",
    "effective_date",
    "fingerprint",
    "policy_copy",
    "resolve_commit",
]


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
        current_policy: Callable[[], dict] | None = None,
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
        # BE의 현재 정책 조회(#500). 없으면(None) Delta 3.0.0을 만들지 않는다
        self.current_policy = current_policy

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
        truth = load_answer_key(self.answer_key)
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
            simulator, unavailable = (
                build_simulator(self.simulator_for, base) if wanted else (None, None)
            )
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
                if check_result is not None and self.current_policy and not state.run_error:
                    self._record_delta_v3(state, base, check_result)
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
                evaluate_assessment_impact(state, base, simulator, self.on_stage)
            if truth is not None and state.status == "VALIDATED":
                evaluate_ground_truth(state, base, truth, simulator, unavailable, self.on_stage)
        finally:
            self._finalize(state, purpose, counting, started)
        return state, patch

    def _record_delta_v3(
        self, state: AgentState, base: dict[str, bytes], check_result: dict
    ) -> None:
        """v2 수정안 옆에 Delta 3.0.0과 그 검증 결과를 delta-v3.json으로 남긴다(#500)."""
        self.on_stage("VALIDATING", "현재 승인 정책에 Delta 3.0.0을 적용해 검증한다")
        today = now_utc()[:10]
        try:
            future = {
                change["source_quote"]
                for change in check_result.get("changes") or []
                if str(
                    change.get("effective_from")
                    or (change.get("rule") or {}).get("effective_from")
                    or ""
                )
                > today
                and change.get("source_quote")
            }
            policy = self.current_policy()
            items = verify_converted(
                state.regulation_deltas,
                state.delta_results,
                self.store,
                policy,
                base,
                runner=self.validator,
                future_quotes=future,
            )
        except Exception as exc:  # noqa: BLE001 - 기록용 경로라 v2 실행을 깨지 않는다
            state.notes.append(f"Delta 3.0.0 검증을 하지 못했다: {exc}")
            return
        record = {"state_hash": policy["stateHash"], "purpose": state.purpose, "items": items}
        state.delta_v3 = record
        state.logs["delta-v3.json"] = json.dumps(record, ensure_ascii=False, indent=1) + "\n"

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
        """이전 수정안의 diff를 새 기준 커밋에 적용해 모델 없이 다시 검증한다(#190)."""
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
        truth = load_answer_key(self.answer_key)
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
                simulator, unavailable = build_simulator(self.simulator_for, base)
                if unavailable and assessment_impact:
                    state.notes.append(f"대표 입력 판정 비교를 하지 못했다: {unavailable}")
                if assessment_impact and simulator is not None:
                    evaluate_assessment_impact(state, base, simulator, self.on_stage)
                if truth is not None:
                    evaluate_ground_truth(state, base, truth, simulator, unavailable, self.on_stage)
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

    @staticmethod
    def _candidate(base: dict[str, bytes], state: AgentState) -> dict[str, bytes]:
        return candidate_snapshot(base, state)

    def _simulator(self, base: dict[str, bytes]) -> tuple[RepoSimulator | None, str | None]:
        return build_simulator(self.simulator_for, base)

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
            admissions = items_from_check_result(
                self.store, check_result, base, commit, state, researcher
            )
        else:
            admissions = [admit(delta, self.store, base, commit=commit) for delta in deltas or []]
        if researcher is not None:
            admissions = research_invalid_admissions(
                self.store, admissions, base, commit, state, researcher
            )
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
