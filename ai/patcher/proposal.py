"""유지보수 실행의 결과 파일(reports/patches/<run_id>/): 변경 보고서와, 있으면 수정안.

- report.md: 변경 보고서(사람이 읽는 요약). 끝난 실행마다 쓴다.
- logs/: 점검 결과와 연구 기록
- 수정안은 미검증(UNVALIDATED)과 검증 실패에만 있다(용어집). 그때만 쓴다.
  - proposal.json: 실행 상태 전체(변경, 경로, 모델 시도, 비용). 형식은 저장소
    루트 contracts/change-proposal.schema.json이 정한다.
  - patch.diff: 바꾼 파일의 차이(그 SHA-256이 proposal_hash), files/: 바꾼 파일의 새 내용

하네스는 수정안을 내는 데까지만 한다. 대상 파일을 쓰거나 커밋하지 않는다. 승인·반려와 반영은
#8의 BE와 별도 반영 작업이 맡는다(ADR-0005).
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from core.target import AI
from patcher.state import AgentState

REPORTS = AI.parent / "reports" / "patches"
STATUS_KO = {
    "UNVALIDATED": "미검증",
    "VALIDATED": "검증 통과",  # 검증하던 때에 남은 실행
    "NO_CHANGE": "변경 없음",
    "ESCALATED": "사람 확인 필요",
    "FAILED": "검증 실패",
}
# 수정안이 있는 실행 결과(용어집). VALIDATED는 검증하던 때에 남은 실행을 읽을 때만 나온다
HAS_PROPOSAL = ("UNVALIDATED", "VALIDATED", "FAILED")
NO_PROPOSAL_KO = {
    "NO_CHANGE": "바꿀 규정 변경이 없어 수정안이 없다.",
    "ESCALATED": "사람 확인 필요로 넘긴 변경만 있어 수정안이 없다. 위의 까닭을 사람이 확인한다.",
}


def _cell(text) -> str:
    return str(text).replace("|", "/").replace("\n", " ")


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def write_outputs(state: AgentState, out: Path = REPORTS, *, patch: str = "") -> Path:
    """변경 보고서와 검증 로그를 쓰고, 수정안이 있는 실행 결과면 수정안도 쓴다(폴더를 돌려준다).

    실제 BE 대상은 기준 커밋의 사본과 비교한 diff를 patch로 준다(작업 트리를 보지 않는다).
    """
    folder = out / state.run_id
    folder.mkdir(parents=True, exist_ok=False)
    changed = bool(state.files or state.deleted_files)
    state.proposal_hash = _sha(patch) if changed else None
    for path, text in state.logs.items():
        log = folder / path
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(text, encoding="utf-8")
    if state.status in HAS_PROPOSAL:
        for path, content in state.files.items():  # 지운 파일(deleted_files)은 쓰지 않는다
            file = folder / "files" / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(content, encoding="utf-8")
        (folder / "patch.diff").write_text(patch, encoding="utf-8")
        data = state.as_dict()
        data["files"] = {path: _sha(content) for path, content in state.files.items()}
        (folder / "proposal.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
        )
    (folder / "report.md").write_text(render_report(state, patch), encoding="utf-8")
    if state.logic_plans:
        plans = {"run_id": state.run_id, "plans": state.logic_plans}
        (folder / "logic-plans.json").write_text(
            json.dumps(plans, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
        )
    if state.source_checks is not None:
        checks = {"run_id": state.run_id, "sources": state.source_checks}
        (folder / "source-checks.json").write_text(
            json.dumps(checks, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
        )
    return folder


TARGET_KO = {"backend": "실제 BE(저장소의 정책 원본)"}
PURPOSE_KO = {"operation": "운영 요청", "demo": "시연 요청"}


def _base_label(state: AgentState) -> str:
    if state.base_commit:
        return f"커밋 {state.base_commit[:12]}"
    return "커밋되지 않은 대상"


def render_report(state: AgentState, patch: str) -> str:
    lines = [
        f"# 변경 보고서 {state.run_id}",
        "",
        state.created_at[:10],
        "",
        f"- 목표: {state.goal}",
        f"- 상태: **{STATUS_KO.get(state.status, state.status)}**",
        f"- 기준: {_base_label(state)}, 대상 지문 {state.base_fingerprint[:12]}",
    ]
    lines.append("- 검증: 실행하지 않음(이 수정안의 동작은 확인하지 않았다)")
    purpose = PURPOSE_KO.get(state.purpose or "", "CLI 실행")
    lines.append(f"- 대상: {TARGET_KO[state.target_kind]}, {purpose}")
    if state.proposal_hash:
        lines.append(f"- 수정안 해시(patch.diff의 SHA-256): {state.proposal_hash[:12]}")
    usage = state.llm_usage or {}
    lines.append(
        f"- 비용: 모델 요청 {usage.get('requests', 0)}회"
        f"(토큰 {usage.get('prompt_tokens', 0)}+{usage.get('completion_tokens', 0)}), "
        f"{state.seconds}초"
    )
    lines += [
        "",
        "## 변경과 처리 경로",
        "",
        "| 변경 | 내용 | 경로 | 까닭 |",
        "| :-- | :-- | :-- | :-- |",
    ]
    for delta_id, route in state.routes.items():
        lines.append(
            f"| {delta_id} | {_cell(_rule_of(state, delta_id))} | {route['kind']} "
            f"| {_cell(route['reason'])[:300]} |"
        )
    if state.snapshots:
        lines += [
            "",
            "## 공식 출처 점검",
            "",
            "점검 결과 전체는 `logs/check-result.json`에 있다. 수집하지 못한 출처는 아래 처리 "
            "결과에 사람 확인 필요로 남는다.",
            "",
            "| 출처 | 이전 원문 | 새 원문 |",
            "| :-- | :-- | :-- |",
        ]
        for snap in state.snapshots:
            before = (snap["previous_hash"] or "없음(처음 점검)")[:12]
            lines.append(f"| {snap['source_id']} | {before} | {snap['new_hash'][:12]} |")
    if state.delta_results:
        lines += [
            "",
            "## Delta v2 처리 결과",
            "",
            "시행일은 근거 출처 문서의 업데이트 일자(원문 일자 → 문서 메타데이터 → 수집 시점) 중 "
            "가장 늦은 것이다(#325).",
            "",
            "| 항목 | 대상 규정 | 결과 | 시행일(근거) | 바뀐 파일 | 까닭 |",
            "| :-- | :-- | :-- | :-- | :-- | :-- |",
        ]
        for item in state.delta_results:
            reasons = "; ".join(item["reasons"]) or "-"
            files = ", ".join(f"`{f}`" for f in item["changed_files"]) or "-"
            lines.append(
                f"| {item['id']} | {_cell(item['target_rule_id'] or '-')} "
                f"| {STATUS_KO.get(item['status'], item['status'])} "
                f"| {_cell(_effective_label(item.get('effective_date')))[:300]} | {files} "
                f"| {_cell(reasons)[:400]} |"
            )
    if state.logic_plans:
        lines += _plan_section(state)
    if state.actions:
        lines += ["", "## 한 일", "", *[f"- {action}" for action in state.actions]]
    if state.files or state.deleted_files:
        diff_lines = patch.splitlines()
        added = sum(1 for x in diff_lines if x.startswith("+") and not x.startswith("+++"))
        removed = sum(1 for x in diff_lines if x.startswith("-") and not x.startswith("---"))
        lines += ["", "## 바꾼 파일", "", *[f"- `{path}`" for path in state.files]]
        lines += [f"- `{path}`(지움)" for path in state.deleted_files]
        lines.append(f"- 차이는 `patch.diff`(더한 줄 {added}, 뺀 줄 {removed})")
    risks = [f"{rid}: {r['risk']}" for rid, r in state.routes.items() if r.get("risk")]
    if risks or state.escalations or state.notes:
        lines += ["", "## 사람이 볼 것", ""]
        lines += [f"- {risk}" for risk in risks]
        lines += [
            f"- {e['delta']} 사람 확인 필요: {e['reason']}"
            + (" (다시 실행하면 풀릴 수 있다)" if e.get("retryable") else "")
            for e in state.escalations
        ]
        lines += [f"- {note}" for note in state.notes]
    if state.status in HAS_PROPOSAL:
        next_step = (
            "검증을 실행하지 않은 수정안이다. 사람이 내용을 확인해야 한다."
            " 하네스는 대상 코드를 바꾸지 않았다."
        )
    else:
        next_step = f"{NO_PROPOSAL_KO[state.status]} 하네스는 대상 코드를 바꾸지 않았다."
    lines += ["", "## 다음 단계", "", next_step]
    return "\n".join(lines) + "\n"


PLAN_BRANCH_KO = {"DATA": "데이터 수정안", "CODE": "코드 수정", "HUMAN": "사람 확인"}


def _plan_section(state: AgentState) -> list[str]:
    """원문 변경의 표준 로직 유형 단위 처리(#462)."""
    lines = [
        "",
        "## 표준 로직 유형별 처리",
        "",
        "상세(근거 인용과 원문 위치)는 `logic-plans.json`에 있다.",
        "",
        "| 항목 | 갈래 | 규정 | 표준 로직 유형 | 묶인 해석 결정 | 까닭 |",
        "| :-- | :-- | :-- | :-- | :-- | :-- |",
    ]
    for plan in state.logic_plans:
        lines.append(
            f"| {plan['item']} | {PLAN_BRANCH_KO[plan['branch']]} "
            f"| {_cell(', '.join(plan['regulation_ids']))} "
            f"| {_cell(', '.join(plan['logic_types']) or '-')} "
            f"| {_cell(', '.join(plan['decisions']) or '-')} "
            f"| {_cell('; '.join(plan['reasons']) or '-')[:300]} |"
        )
    return lines


EFFECTIVE_STATUS_KO = {
    "CONFIRMED": "사람이 확인함",
    "SOURCE_TEXT_DATE": "원문 일자",
    "SOURCE_METADATA_DATE": "문서 메타데이터",
    "SNAPSHOT_COLLECTED_DATE": "수집 시점",
    "UNVERIFIED": "확인되지 않음",
    "UNKNOWN": "불명",
}


def _effective_label(effective: dict | None) -> str:
    """변경 보고서의 시행일 칸: 일자, 근거, 사유."""
    if not effective:
        return "-"
    status = EFFECTIVE_STATUS_KO.get(effective["status"], effective["status"])
    label = f"{effective['date'] or '불명'} ({status})"
    return f"{label}: {effective['reason']}" if effective.get("reason") else label


def _rule_of(state: AgentState, item_id: str) -> str:
    item = next((i for i in state.delta_results if i["id"] == item_id), None)
    return (item or {}).get("target_rule_id") or ""
