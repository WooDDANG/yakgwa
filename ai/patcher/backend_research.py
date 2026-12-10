"""점검 결과의 Delta v2 변환·승인 판정 및 연구 에이전트 어댑터."""

from __future__ import annotations

from collections.abc import Callable

from checker.capabilities import Capabilities
from checker.store import SnapshotStore
from core.admission import CODE_REASON, Admission, admit
from core.delta_v2 import deltas_from_check_result
from llm.client import LlmClient
from patcher.backend_helpers import _DATA_PLAN, _change_id, _item, _regulation_of
from patcher.logic_plan import CODE as PLAN_CODE
from patcher.logic_plan import DATA as PLAN_DATA
from patcher.logic_plan import LogicPlanner
from patcher.state import AgentState
from researcher.agent import Researcher, ResearchItem, ResearchOutcome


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


def _carry(state: AgentState, item_id: str, delta_id: str) -> None:
    """점검 결과 항목의 로직 유형을 그 항목에서 만든 Delta에도 붙인다(먼저 붙은 AI 선택을 둔다)."""
    found = state.logic_types.get(item_id)
    kept = state.logic_types.get(delta_id)
    if found and (kept is None or kept["chosen_by"] != "AI"):
        state.logic_types[delta_id] = found


def _mismatch_note(target: str, described: dict) -> str:
    mapped = ", ".join(str(m["name_ko"] or m["id"]) for m in described["mapped"])
    chosen = described["name_ko"] or "없음"
    return f"로직 유형이 대응표와 다름({target}): 대응표 {mapped}, AI 선택 {chosen}"


def items_from_check_result(
    store: SnapshotStore,
    report: dict,
    base: dict[str, bytes],
    commit: str,
    state: AgentState,
    researcher: _Research | None = None,
) -> list[Admission]:
    """점검 결과 → 승인 판정을 받은 Delta v2. 바꾸지 못한 변경은 사람 확인 필요 항목이 된다."""
    # 표준 로직 유형 단위로 갈래를 먼저 정한다(#462). 데이터 수정이 아니면 Delta로 안 바꾼다
    planner = LogicPlanner(base)
    plans = planner.plan(report)
    state.logic_plans = [plan.as_dict() for plan in plans.values()]
    for section in ("changes", "needs_review"):
        for index, item in enumerate(report.get(section) or []):
            item_id = f"check_result/{section}/{index}"
            if described := planner.describe(item, plans.get(item_id)):
                state.logic_types[item_id] = described
                if described["mismatch"]:
                    rule = item.get("rule_id") or (item.get("rule") or {}).get("rule_id")
                    target = rule or f"{index + 1}번째 항목"
                    state.notes.append(_mismatch_note(target, described))
    changes = report.get("changes") or []
    kept = [
        i for i in range(len(changes)) if plans.get(_change_id(i), _DATA_PLAN).branch == PLAN_DATA
    ]
    conversion = deltas_from_check_result(
        {**report, "changes": [changes[i] for i in kept]},
        base=base,
        store=store,
        base_commit=commit,
    )
    for escalation in conversion.escalations:
        escalation.change = kept[escalation.change]  # 걸러내기 전 순번으로 되돌린다
    for delta_id, indices in conversion.sources.items():
        for index in indices:
            _carry(state, _change_id(kept[index]), delta_id)
    for i in range(len(changes)):
        plan = plans.get(_change_id(i))
        if plan is not None and plan.branch != PLAN_DATA:
            change = changes[i]
            rule_id = change.get("rule_id") or (change.get("rule") or {}).get("rule_id")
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
        if researcher is not None and not code:
            target = _regulation_of(escalation.rule_id, base) if change.get("op") != "ADD" else None
            found = researcher.run(ResearchItem(item_id, reasons, change, target), conversion)
            if found is not None:
                reasons = found
            else:
                _carry(state, item_id, conversion.deltas[-1]["id"])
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
            item.get("type") == "NEW_CONDITION_TYPE" and item.get("reason") == "LLM_NEW_CONDITION"
        )
        plan = plans.get(item_id)
        planned = plan is not None and plan.branch != PLAN_DATA
        if planned:  # 표준 로직 유형 단위의 판단: 해석 결정·코드 수정·근거 없음
            code = code or plan.branch == PLAN_CODE
            reasons = [*plan.reasons, *reasons]
        if code:
            reasons.insert(0, CODE_REASON)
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
                _carry(state, item_id, conversion.deltas[-1]["id"])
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
    # 연구가 낸 delta(conversion.deltas에 더해짐)는 아직 승인 판정을 받지 않았다
    judged = {id(a.delta): a for a in conversion.admissions.values()}
    return [judged.get(id(d)) or admit(d, store, base, commit=commit) for d in conversion.deltas]


def research_invalid_admissions(
    store: SnapshotStore,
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
        reasons = [f"변경 목록 검사 실패: {error}" for error in admission.errors]
        item = ResearchItem(delta_id, reasons, delta, target if isinstance(target, str) else None)
        outcome = researcher.research(item)
        if outcome.status == "PROPOSED":
            adopted = researcher.adopt(outcome, taken)
            _carry(state, delta_id, str(adopted.get("id")))
            kept.append(admit(adopted, store, base, commit=commit))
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
