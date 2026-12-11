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

from checker.pipeline import now_utc
from checker.sampling import mark_dismissed_samples, sample_size_from
from checker.store import SnapshotStore
from core.admission import CODE, STALE, admit
from core.delta_apply import DataProposal, apply_delta, unified_diff
from core.patch_apply import (
    PatchConflict,
    PatchError,
    apply_patch,
    data_patch_paths,
    validate_data_patch,
)
from core.policy_diff import policy_diff
from core.target import REPO, repo_snapshot
from core.unreviewed_limit import looser_limits
from llm.client import merge_usage
from patcher.backend_helpers import (
    CHECK_RESULT_LOG,
    RESEARCH_LOG,
    TARGET_DISPLAY,
    Collect,
    ResearchFactory,
    RunError,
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
from patcher.state import AgentState

__all__ = [
    "CHECK_RESULT_LOG",
    "RESEARCH_LOG",
    "TARGET_DISPLAY",
    "BackendHarness",
    "Collect",
    "ResearchFactory",
    "RunError",
    "effective_date",
    "fingerprint",
    "policy_copy",
    "resolve_commit",
]


NOT_VALIDATED_REASON = "수정안 작성(검증하지 않음)"


class BackendHarness:
    """실제 BE 대상 유지보수 실행 하나를 맡는다."""

    def __init__(
        self,
        store: SnapshotStore,
        root: Path = REPO,
        on_stage: Callable[[str, str], None] | None = None,
        log: Callable[[str], None] = print,
    ) -> None:
        self.store = store
        self.root = root
        self.on_stage = on_stage or (lambda stage, message: None)
        self.log = log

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
    ) -> tuple[AgentState, str]:
        """수정안을 만든다. (실행 상태, 합친 수정안의 diff)

        collect를 주면(공식 출처 점검 입력) 먼저 그것으로 점검 결과를 만든다. 만든 점검 결과는
        실행 폴더의 logs/check-result.json에, 비교한 원문 스냅샷은 `state.snapshots`에 남는다.
        """
        started = time.monotonic()
        commit = resolve_commit(self.root, base_commit or "HEAD")
        base = repo_snapshot(self.root, commit)
        state = self._state(goal, run_id, purpose, commit, base, base_release)
        sample_size = 0
        if collect is not None:
            try:  # 수집과 모델 호출 비용을 쓰기 전에 설정이 틀렸는지 먼저 본다
                sample_size = sample_size_from(os.environ)
            except ValueError as exc:
                raise RunError(str(exc)) from exc
        patch = ""
        try:
            if collect is not None:
                with policy_copy(base) as policy_root:
                    collected = collect(policy_root)
                check_result, state.snapshots = collected[0], collected[1]
                # 점검 내역은 있으면 남기는 부가 산출물이다(없어도 실행 결과는 같다)
                state.source_checks = collected[2] if len(collected) > 2 else None
                state.title = collected[3] if len(collected) > 3 else None
                # 걸러진 구간의 확인용 표본: 표시만 하고 검토 항목·실행 결과는 바꾸지 않는다(#369)
                mark_dismissed_samples(check_result, run_id, sample_size)
                text = json.dumps(check_result, ensure_ascii=False, indent=1) + "\n"
                state.logs[CHECK_RESULT_LOG] = text
            researcher = None
            if research:
                made = research(commit)
                researcher = _Research(made, self.on_stage)
            try:
                patch = self._run(state, base, commit, check_result, deltas, researcher)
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
        finally:
            self._finalize(state, started)
        return state, patch

    @staticmethod
    def _finalize(state: AgentState, started: float) -> None:
        # 검증을 실행하지 않으므로 어떤 수정안도 승인 가능(approvable)으로 표시하지 않는다
        state.seconds = round(time.monotonic() - started, 1)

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
    ) -> tuple[AgentState, str]:
        """이전 수정안의 diff를 새 기준 커밋에 모델 없이 다시 적용한다(#190)."""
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
        base = repo_snapshot(self.root, commit)
        state = self._state(goal, run_id, purpose, commit, base, base_release)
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
            new_patch = self._revalidated(state, base, files)
        finally:
            self._finalize(state, started)
        return state, new_patch

    @staticmethod
    def _escalate_revalidation(state: AgentState, reason: str) -> None:
        state.status = "ESCALATED"
        state.delta_results.append(_item("revalidation", "ESCALATED", "ESCALATE", [reason]))
        state.routes = {"revalidation": {"kind": "ESCALATE", "reason": reason}}
        state.escalations = [{"delta": "revalidation", "reason": reason, "retryable": False}]

    def _revalidated(
        self, state: AgentState, base: dict[str, bytes], files: dict[str, bytes | None]
    ) -> str:
        """새 기준에 적용된 파일로 상태를 채우고 새 diff를 돌려준다."""
        state.status = "UNVALIDATED"
        diff = unified_diff(base, files)
        state.policy_diff = policy_diff(base, files)
        state.files = {p: c.decode("utf-8") for p, c in sorted(files.items()) if c is not None}
        state.deleted_files = sorted(p for p, c in files.items() if c is None)
        state.actions.append(f"이전 수정안 다시 적용: {', '.join(sorted(files))}")
        state.delta_results.append(
            {
                **_item("revalidation", state.status, "DATA", []),
                "changed_files": sorted(files),
                "diff": diff,
            }
        )
        state.routes = {"revalidation": {"kind": "DATA", "reason": NOT_VALIDATED_REASON}}
        return diff

    def _run(
        self,
        state: AgentState,
        base: dict[str, bytes],
        commit: str,
        check_result: dict | None,
        deltas: list[dict] | None,
        researcher: _Research | None = None,
    ) -> str:
        self.on_stage(
            "ROUTING",
            f"실제 BE 대상(기준 커밋 {commit[:12]})의 바뀐 내용을 규정별 변경 목록으로 정리한다",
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

        proposals: list[DataProposal] = []
        if applicable:
            count = len(applicable)
            self.on_stage("DATA_PATCH", f"변경 목록을 정책 원본 사본에 적용한다({count}건)")
        for admission in applicable:
            delta = admission.delta
            proposal = apply_delta(admission)
            self.log(f"{proposal.delta_id}: {proposal.status} {'; '.join(proposal.reasons)}")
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

        drafted = self._without_overlaps([p for p in proposals if p.status == "UNVALIDATED"], state)
        drafted = self._without_looser_limits(drafted, state, base)
        failed = [p for p in proposals if p.status == "FAILED"]
        files: dict[str, bytes | None] = {}
        for proposal in drafted or failed:
            files.update(proposal.files)
        status = "UNVALIDATED" if drafted else "FAILED" if failed else None
        if drafted:
            state.actions += [f"{p.delta_id} 데이터: {', '.join(sorted(p.files))}" for p in drafted]

        state.files = {p: c.decode("utf-8") for p, c in sorted(files.items()) if c is not None}
        state.deleted_files = sorted(p for p, c in files.items() if c is None)
        if status is None:
            escalated = any(item["status"] == "ESCALATED" for item in state.delta_results)
            state.status = "ESCALATED" if escalated else "NO_CHANGE"
        else:
            state.status = status
        state.routes = {
            item["id"]: {
                "kind": item["route"],
                "reason": "; ".join(item["reasons"]) or NOT_VALIDATED_REASON,
            }
            for item in state.delta_results
        }
        state.escalations = [
            {"delta": item["id"], "reason": "; ".join(item["reasons"]), "retryable": False}
            for item in state.delta_results
            if item["status"] == "ESCALATED"
        ]
        left = [item["id"] for item in state.delta_results if item["status"] == "FAILED"]
        if drafted and left:
            state.notes.append(
                f"검증 실패한 항목({', '.join(left)})은 수정안에 넣지 않았다"
                "(변경 보고서의 까닭을 본다)"
            )
        _link_plans(state)
        state.policy_diff = policy_diff(base, files)
        return unified_diff(base, files) if files else ""

    def _without_overlaps(self, drafted: list[DataProposal], state: AgentState):
        """같은 파일을 바꾸는 항목이 겹치면 뒤의 것을 사람 확인 필요로 돌린다."""
        kept, seen = [], set()
        for proposal in drafted:
            overlap = seen & set(proposal.files)
            if overlap:
                reason = f"앞의 항목과 같은 파일을 바꾼다: {', '.join(sorted(overlap))}"
                self._hand_over(state, proposal, reason)
                continue
            seen |= set(proposal.files)
            kept.append(proposal)
        return kept

    def _without_looser_limits(
        self, drafted: list[DataProposal], state: AgentState, base: dict[str, bytes]
    ) -> list[DataProposal]:
        """검토 안 됨 기준이 가장 엄격한 분류보다 느슨해지면 사람 확인 필요로 돌린다(#175).

        그 기준을 늘리는 항목은 수정안에서 뺀다. 다른 분류만 엄격해졌으면 낮출지 묻는 항목을 더한다.
        """
        files = {path: content for p in drafted for path, content in p.files.items()}
        for limit in looser_limits(base, files):
            rule = (
                "목적지 분류를 검토하지 않은 품목은 가장 엄격한 기준을 쓴다(#175). "
                f"이 변경 뒤 가장 엄격한 기준은 {limit.strictest}일인데 "
            )
            proposal = next((p for p in drafted if limit.path in p.files), None)
            if proposal is not None:
                reason = f"{rule}{limit.days}일로 바꾸는 변경이라 수정안에 넣지 않았다"
                self._hand_over(state, proposal, reason)
                drafted = [p for p in drafted if p is not proposal]
                continue
            reason = f"{rule}이 규정은 {limit.days}일 그대로다. {limit.strictest}일로 낮출지 정한다"
            state.delta_results.append(
                _item(
                    f"unreviewed_limit/{limit.rule_id}",
                    "ESCALATED",
                    "ESCALATE",
                    [reason],
                    target_rule_id=limit.rule_id,
                )
            )
        return drafted

    @staticmethod
    def _hand_over(state: AgentState, proposal: DataProposal, reason: str) -> None:
        """수정안에 넣지 않은 항목을 사람 확인 필요로 돌린다."""
        item = next(i for i in state.delta_results if i["id"] == proposal.delta_id)
        item.update(
            status="ESCALATED", route="ESCALATE", reasons=[reason], changed_files=[], diff=""
        )
