"""유지보수 실행의 결과 파일(reports/patches/<run_id>/): 변경 보고서와, 있으면 수정안.

- report.md: 변경 보고서(사람이 읽는 요약). 끝난 실행마다 쓴다.
- logs/: 검증 시도(validation_attempts)마다의 결과 파일
- 수정안은 검증 통과와 검증 실패에만 있다(용어집). 그때만 쓴다.
  - proposal.json: 실행 상태 전체(변경, 경로, 모델 시도, 검증, 판정 변화, 비용). 형식은 저장소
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
from patcher.pr_body import _cell, render_pr_body
from patcher.state import AgentState

REPORTS = AI.parent / "reports" / "patches"
STATUS_KO = {
    "VALIDATED": "검증 통과",
    "NO_CHANGE": "변경 없음",
    "ESCALATED": "사람 확인 필요",
    "FAILED": "검증 실패",
}
HAS_PROPOSAL = ("VALIDATED", "FAILED")  # 수정안이 있는 실행 결과(용어집)
NO_PROPOSAL_KO = {
    "NO_CHANGE": "바꿀 규정 변경이 없어 수정안이 없다.",
    "ESCALATED": "사람 확인 필요로 넘긴 변경만 있어 수정안이 없다. 위의 까닭을 사람이 확인한다.",
}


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
    if state.code_change_requests:
        requests = {"run_id": state.run_id, "requests": state.code_change_requests}
        (folder / "code-change-requests.json").write_text(
            json.dumps(requests, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
        )
    body = render_pr_body(state)  # 샌드박스·정답 관문을 통과한 수정안만 PR 본문이 있다
    if body is not None:
        (folder / "pr-body.md").write_text(body, encoding="utf-8")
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
        f"- 검증 기준: {_base_label(state)}, 대상 지문 {state.base_fingerprint[:12]}",
    ]
    purpose = PURPOSE_KO.get(state.purpose or "", "CLI 실행")
    lines.append(f"- 대상: {TARGET_KO[state.target_kind]}, {purpose}")
    if state.proposal_hash:
        lines.append(f"- 수정안 해시(patch.diff의 SHA-256): {state.proposal_hash[:12]}")
    usage = state.llm_usage or {}
    lines.append(
        f"- 비용: 모델 요청 {usage.get('requests', 0)}회"
        f"(토큰 {usage.get('prompt_tokens', 0)}+{usage.get('completion_tokens', 0)}), "
        f"샌드박스 검증 {state.runner_runs}회, {state.seconds}초"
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
    if state.code_change_requests:
        lines += _code_change_section(state)
    if state.actions:
        lines += ["", "## 한 일", "", *[f"- {action}" for action in state.actions]]
    if state.files or state.deleted_files:
        diff_lines = patch.splitlines()
        added = sum(1 for x in diff_lines if x.startswith("+") and not x.startswith("+++"))
        removed = sum(1 for x in diff_lines if x.startswith("-") and not x.startswith("---"))
        lines += ["", "## 바꾼 파일", "", *[f"- `{path}`" for path in state.files]]
        lines += [f"- `{path}`(지움)" for path in state.deleted_files]
        lines.append(f"- 차이는 `patch.diff`(더한 줄 {added}, 뺀 줄 {removed})")
    if state.validation:
        v = state.validation
        lines += [
            "",
            "## 전체 검증(일회용 컨테이너, 네트워크 없음)",
            "",
            f"- 타입 검사: {'통과' if v['typecheck_ok'] else '실패'}",
            f"- 시험: {v['tests_total']}개 중 실패 {v['tests_failed']}개",
        ]
    if state.impact:
        changed = [row for row in state.impact if row["changed"]]
        lines += [
            "",
            "## 대표 입력의 판정 변화(Shadow Impact Diff)",
            "",
            f"대표 입력 {len(state.impact)}개 중 {len(changed)}개의 판정이 바뀐다.",
        ]
        if changed:
            lines += ["", "| 입력 | 전 | 후 | |", "| :-- | :-- | :-- | :-- |"]
            for row in changed:
                mark = "완화(확인 필요)" if row["looser"] else ""
                lines.append(f"| {row['label_ko']} | {row['before']} | {row['after']} | {mark} |")
    truth = state.ground_truth
    if truth:
        lines += [
            "",
            "## 독립 정답 검사",
            "",
            f"모델에게 보여 주지 않은 기대 판정 {truth['total']}개로 반영 뒤 엔진을 검사했다"
            f"(`{truth['source']}`).",
        ]
        if truth.get("error"):
            lines += [
                "",
                f"검사하지 못함: {_cell(truth['error'])[:300]}",
                "",
                "**독립 정답 검사를 하지 못해 이 수정안은 승인할 수 없다.**",
            ]
        else:
            lines += _backend_truth_lines(truth)
            if truth.get("failed"):
                lines += [
                    "",
                    "**틀린 판정이 있어 이 수정안은 승인할 수 없다.**",
                    "",
                    "법령이 실제로 바뀌어 정답이 낡았다면 사람이 독립 정답을 먼저 고친 뒤 다시"
                    " 실행한다(에이전트는 독립 정답을 고치지 않는다).",
                ]
    if state.validation_attempts:
        lines += [
            "",
            "## 검증 시도",
            "",
            "| 종류 | 결과 | 시작 | 끝 | 로그 |",
            "| :-- | :-- | :-- | :-- | :-- |",
        ]
        for attempt in state.validation_attempts:
            lines.append(
                f"| {attempt['kind']} | {'통과' if attempt['ok'] else '실패'} "
                f"| {attempt['started_at']} "
                f"| {attempt['finished_at']} | `{attempt['log_path']}` |"
            )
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
    if state.approvable:
        next_step = (
            "승인할 수 있는 수정안이다. 승인·반려와 반영은 #8의 BE가 맡는다"
            "(하네스는 대상 코드를 바꾸지 않는다)."
        )
    elif state.status in HAS_PROPOSAL:
        next_step = (
            "승인할 수 없는 수정안이다(위의 까닭을 본다). 하네스는 대상 코드를 바꾸지 않았다."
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


CODE_CHANGE_STATUS_KO = {
    "VALID": "타당한 요청",
    "INVALID": "받지 않음(검사 실패)",
    "NOT_NEEDED": "코드 변경 불필요",
    "UNAVAILABLE": "분석 못 함",
}


def _code_change_section(state: AgentState) -> list[str]:
    """엔진 코드 변경 요청과 근거의 타당성(patcher.logic_gap)."""
    lines = [
        "",
        "## 엔진 코드 변경 요청",
        "",
        "코드를 바꾸지는 않는다. 근거 발췌는 바뀐 원문에서 다시 찾은 것만 싣고, 상세는 "
        "`code-change-requests.json`에 있다.",
        "",
        "| 항목 | 판정 | 대상 유형 | 근거 | 요약·까닭 |",
        "| :-- | :-- | :-- | :-- | :-- |",
    ]
    for request in state.code_change_requests:
        proposed = request["proposed_type"] or {}
        target = request["logic_type_id"] or proposed.get("nameKo") or "-"
        if closest := proposed.get("closest"):
            target += f" (가장 가까운 유형 {closest['logicTypeId']})"
        summary = request["summary"] or "; ".join(request["problems"]) or "-"
        lines.append(
            f"| {request['item']} | {CODE_CHANGE_STATUS_KO[request['status']]} "
            f"| {_cell(target)} | {len(request['evidence'])}건 | {_cell(summary)[:300]} |"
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


def _truth_mark(row: dict) -> str:
    """실제 BE 대상 독립 정답 평가의 사례 한 줄 표시."""
    if row["ok"]:
        return "맞음: 이 수정안이 바로잡았다" if row.get("before") != row["got"] else "맞음"
    if row.get("pre_existing"):
        mark = "기존 불일치: 과소판정" if row["under"] else "기존 불일치"
    else:
        mark = "틀림: 과소판정" if row["under"] else "틀림"
    return f"{mark} ({_cell(row['error'])[:80]})" if row.get("error") else mark


def _backend_truth_lines(truth: dict) -> list[str]:
    """실제 BE 대상 독립 정답 평가(#296): 기준 정책과 수정안 정책의 판정을 기대와 함께 보인다.

    판정이 기대와 다르거나 수정안이 바꾼 사례만 표에 싣고, 나머지는 건수만 적는다.
    """
    rows = truth["cases"]
    shown = [row for row in rows if not row["ok"] or row.get("before") != row["got"]]
    lines = [
        "",
        f"같은 입력을 기준 정책과 수정안 정책으로 판정했다. 맞음 {sum(r['ok'] for r in rows)}건,"
        f" 틀림 {truth['failed']}건, 기존 불일치 {truth.get('pre_existing', 0)}건이다."
        " 기존 불일치는 기준 정책부터 기대와 달랐고 이 수정안이 바꾸지 않은 판정이라 승인을"
        " 막지 않지만, 정답이 낡았거나 정책 원본이 틀렸다는 뜻이므로 사람이 확인한다.",
    ]
    if shown:
        lines += ["", "| 입력 | 기대 | 기준 | 수정안 | |", "| :-- | :-- | :-- | :-- | :-- |"]
        for row in shown:
            before = row.get("before") or "판정 못 함"
            got = row["got"] or "판정 못 함"
            lines.append(
                f"| {_cell(row['label_ko'])} | {row['expect']} | {before} | {got}"
                f" | {_truth_mark(row)} |"
            )
    if len(rows) > len(shown):
        lines += ["", f"나머지 {len(rows) - len(shown)}건은 기준과 수정안 모두 기대와 같다."]
    return lines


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
