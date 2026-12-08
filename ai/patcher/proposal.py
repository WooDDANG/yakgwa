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

import difflib
import hashlib
import json
from pathlib import Path
from typing import TYPE_CHECKING

from checker.pipeline import now_utc
from core.target import AI
from patcher.state import AgentState, validation_record

if TYPE_CHECKING:
    from core.runner import DockerRunner
    from core.target import Target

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


def diff_text(target: Target, files: dict[str, str]) -> str:
    chunks = []
    for path, new in files.items():
        old_path = target.root / path
        old = old_path.read_text(encoding="utf-8") if old_path.exists() else ""
        chunks += difflib.unified_diff(
            old.splitlines(keepends=True),
            new.splitlines(keepends=True),
            fromfile=f"a/{path}" if old_path.exists() else "/dev/null",
            tofile=f"b/{path}",
        )
    return "".join(chunks)


def write_outputs(
    state: AgentState, target: Target | None, out: Path = REPORTS, patch: str | None = None
) -> Path:
    """변경 보고서와 검증 로그를 쓰고, 수정안이 있는 실행 결과면 수정안도 쓴다(폴더를 돌려준다).

    patch가 없으면 대상(target)의 지금 파일과 비교해 만든다. 실제 BE 대상은 기준 커밋의 사본과
    비교한 diff를 patch로 준다(작업 트리를 보지 않는다).
    """
    folder = out / state.run_id
    folder.mkdir(parents=True, exist_ok=False)
    if patch is None:
        patch = diff_text(target, state.files)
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
    if state.source_checks is not None:
        checks = {"run_id": state.run_id, "sources": state.source_checks}
        (folder / "source-checks.json").write_text(
            json.dumps(checks, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
        )
    return folder


def _cell(text) -> str:
    return str(text).replace("|", "/").replace("\n", " ")


TARGET_KO = {"backend": "실제 BE(저장소의 정책 원본)", "demo": "데모 판단 엔진(시연용)"}
PURPOSE_KO = {"operation": "운영 요청", "demo": "시연 요청"}


def _base_label(state: AgentState) -> str:
    if state.base_commit:
        return f"커밋 {state.base_commit[:12]}"
    return "커밋되지 않은 대상"


def render_report(state: AgentState, patch: str) -> str:
    deltas = {d["id"]: d for d in state.deltas}
    lines = [
        f"# 변경 보고서 {state.run_id}",
        "",
        state.created_at[:10],
        "",
        f"- 목표: {state.goal}",
        f"- 상태: **{STATUS_KO.get(state.status, state.status)}**",
        f"- 검증 기준: {_base_label(state)}, 대상 지문 {state.base_fingerprint[:12]}",
    ]
    if state.purpose or state.target_kind == "backend":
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
        d = deltas.get(delta_id)
        if d is None:  # Delta v2 항목은 아래 'Delta v2 처리 결과'에 자세히 적는다
            lines.append(
                f"| {delta_id} | {_cell(_rule_of(state, delta_id))} | {route['kind']} "
                f"| {_cell(route['reason'])[:300]} |"
            )
            continue
        what = d.get("summary_ko") or d.get("quote") or ""
        subject = d.get("ingredient_inn") or d.get("rule_id") or d.get("applies_to") or ""
        lines.append(
            f"| {delta_id} {d['op']} | {_cell(subject)}: {_cell(what)[:120]} "
            f"| {route['kind']} | {_cell(route['reason'])} |"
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
    if state.actions:
        lines += ["", "## 한 일", "", *[f"- {action}" for action in state.actions]]
    if state.files or state.deleted_files:
        diff_lines = patch.splitlines()
        added = sum(1 for x in diff_lines if x.startswith("+") and not x.startswith("+++"))
        removed = sum(1 for x in diff_lines if x.startswith("-") and not x.startswith("---"))
        lines += ["", "## 바꾼 파일", "", *[f"- `{path}`" for path in state.files]]
        lines += [f"- `{path}`(지움)" for path in state.deleted_files]
        lines.append(f"- 차이는 `patch.diff`(더한 줄 {added}, 뺀 줄 {removed})")
    if state.attempts:
        lines += ["", "## 모델의 코드 작성 시도", ""]
        for attempt in state.attempts:
            result = attempt.get("validation") or {}
            outcome = (
                "검증 통과"
                if result.get("ok")
                else f"정적 검사 실패 {len(attempt['static_errors'])}건"
                if attempt.get("static_errors")
                else f"검증 실패(시험 실패 {result.get('tests_failed', '?')}개)"
                if result
                else attempt.get("decision") or attempt.get("error", "")
            )
            lines.append(
                f"- {attempt['delta']} 시도 {attempt['attempt']}: "
                f"{attempt.get('condition_type') or ''} → {outcome}"
            )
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
            lines += ["", f"검사하지 못함: {_cell(truth['error'])[:300]}"]
        else:
            lines += ["", "| 입력 | 기대 | 결과 | |", "| :-- | :-- | :-- | :-- |"]
            for row in truth["cases"]:
                mark = "맞음" if row["ok"] else ("틀림: 과소판정" if row["under"] else "틀림")
                lines.append(f"| {row['label_ko']} | {row['expect']} | {row['got']} | {mark} |")
        from patcher.truth import passed

        if not passed(truth):
            lines += ["", "**틀린 판정이 있어 이 수정안은 승인할 수 없다.**"]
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


def load_state(folder: Path) -> AgentState:
    """저장한 수정안을 실행 상태로 되살린다(보고서를 다시 쓸 때)."""
    data = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    data["files"] = {
        path: (folder / "files" / path).read_text(encoding="utf-8") for path in data["files"]
    }
    return AgentState(**data)


def check_proposal(folder: Path, target: Target, truth: dict, runner: DockerRunner) -> dict:
    """저장한 수정안을 정답으로 검사하고 proposal.json과 report.md에 결과를 더한다."""
    from patcher.truth import check_truth, passed

    if not (folder / "proposal.json").is_file():
        raise ValueError("수정안이 없는 실행 결과다(수정안은 검증 통과와 검증 실패에만 있다)")
    proposal = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    if not proposal["files"]:
        raise ValueError("바꾼 파일이 없는 수정안이다")
    if target.fingerprint() != proposal["base_fingerprint"]:
        raise ValueError("수정안을 만든 뒤 대상 코드가 바뀌었다. propose를 다시 실행한다")
    files = dict(target.snapshot())
    for path in proposal["files"]:
        files[path] = (folder / "files" / path).read_bytes()
    started_at = now_utc()
    result = check_truth(runner, files, truth)
    proposal["ground_truth"] = result
    attempts = proposal.setdefault("validation_attempts", [])
    record, path, text = validation_record(
        len(attempts) + 1, "GROUND_TRUTH", started_at, now_utc(), passed(result), result
    )
    (folder / path).parent.mkdir(parents=True, exist_ok=True)
    (folder / path).write_text(text, encoding="utf-8")
    attempts.append(record)
    (folder / "proposal.json").write_text(
        json.dumps(proposal, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    patch = (folder / "patch.diff").read_text(encoding="utf-8")
    (folder / "report.md").write_text(render_report(load_state(folder), patch), encoding="utf-8")
    return result
