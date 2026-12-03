"""수정안 파일(reports/patches/<run_id>/)과 사람의 승인·반려(계획서 5.4절 PolicyRelease의 축소판).

- proposal.json: 실행 상태 전체(변경, 경로, 모델 시도, 검증, 판정 변화, 비용). 형식은 저장소
  루트 contracts/change-proposal.schema.json이 정한다.
- patch.diff: 바꾼 파일의 차이(그 SHA-256이 proposal_hash), files/: 바꾼 파일의 새 내용
- logs/: 검증 기록(validation_runs)마다의 결과 파일
- report.md: 사람이 읽는 요약
- approve: 수정안을 만든 뒤 대상이 바뀌지 않았는지 확인하고 파일을 반영한 뒤 release.json을 쓴다.
  --commit을 줄 때만 Git 커밋까지 한다.
"""

from __future__ import annotations

import difflib
import hashlib
import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path

from patcher.harness import AgentState, now_utc, validation_record
from patcher.runner import DockerRunner
from patcher.target import AI, Target
from patcher.truth import check_truth, passed

REPORTS = AI.parent / "reports" / "patches"
STATUS_KO = {
    "VALIDATED": "검증 통과(승인 대기)",
    "NO_CHANGE": "바꿀 것 없음",
    "ESCALATED": "사람 확인 필요(자동 수정 없음)",
    "FAILED": "실패",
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


def write_proposal(state: AgentState, target: Target, out: Path = REPORTS) -> Path:
    folder = out / state.run_id
    folder.mkdir(parents=True, exist_ok=False)
    for path, content in state.files.items():
        file = folder / "files" / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content, encoding="utf-8")
    patch = diff_text(target, state.files)
    (folder / "patch.diff").write_text(patch, encoding="utf-8")
    state.proposal_hash = _sha(patch) if state.files else None
    for path, text in state.logs.items():
        log = folder / path
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(text, encoding="utf-8")
    data = state.as_dict()
    data["files"] = {path: _sha(content) for path, content in state.files.items()}
    (folder / "proposal.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    (folder / "report.md").write_text(render_report(state, patch), encoding="utf-8")
    return folder


def _cell(text) -> str:
    return str(text).replace("|", "/").replace("\n", " ")


def _base_label(state: AgentState) -> str:
    if state.base_commit:
        return f"커밋 {state.base_commit[:12]}"
    return "커밋되지 않은 대상"


def render_report(state: AgentState, patch: str) -> str:
    deltas = {d["id"]: d for d in state.deltas}
    lines = [
        f"# 규정 패치 수정안 {state.run_id}",
        "",
        state.created_at[:10],
        "",
        f"- 목표: {state.goal}",
        f"- 상태: **{STATUS_KO.get(state.status, state.status)}**",
        f"- 검증 기준: {_base_label(state)}, 대상 지문 {state.base_fingerprint[:12]}",
    ]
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
        d = deltas[delta_id]
        what = d.get("summary_ko") or d.get("quote") or ""
        subject = d.get("ingredient_inn") or d.get("rule_id") or d.get("applies_to") or ""
        lines.append(
            f"| {delta_id} {d['op']} | {_cell(subject)}: {_cell(what)[:120]} "
            f"| {route['kind']} | {_cell(route['reason'])} |"
        )
    if state.actions:
        lines += ["", "## 한 일", "", *[f"- {action}" for action in state.actions]]
    if state.files:
        diff_lines = patch.splitlines()
        added = sum(1 for x in diff_lines if x.startswith("+") and not x.startswith("+++"))
        removed = sum(1 for x in diff_lines if x.startswith("-") and not x.startswith("---"))
        lines += ["", "## 바꾼 파일", "", *[f"- `{path}`" for path in state.files]]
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
        if not passed(truth):
            lines += ["", "**틀린 판정이 있어 이 수정안은 승인할 수 없다.**"]
    if state.validation_runs:
        lines += [
            "",
            "## 검증 기록",
            "",
            "| 종류 | 결과 | 시작 | 끝 | 로그 |",
            "| :-- | :-- | :-- | :-- | :-- |",
        ]
        for run in state.validation_runs:
            lines.append(
                f"| {run['kind']} | {'통과' if run['ok'] else '실패'} | {run['started_at']} "
                f"| {run['finished_at']} | `{run['log_path']}` |"
            )
    risks = [f"{rid}: {r['risk']}" for rid, r in state.routes.items() if r.get("risk")]
    if risks or state.escalations or state.notes:
        lines += ["", "## 사람이 볼 것", ""]
        lines += [f"- {risk}" for risk in risks]
        lines += [f"- {e['delta']} 보류: {e['reason']}" for e in state.escalations]
        lines += [f"- {note}" for note in state.notes]
    if state.status == "VALIDATED" and (truth is None or passed(truth)):
        lines += [
            "",
            "## 반영",
            "",
            "검토한 뒤 승인하면 대상에 반영한다(Git 커밋은 --commit을 줄 때만).",
            "",
            "```bash",
            f"uv run python -m patcher approve {state.run_id}",
            "```",
        ]
    return "\n".join(lines) + "\n"


def approve(folder: Path, target: Target, by: str | None = None, commit: bool = False) -> list[str]:
    proposal = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    if proposal["status"] != "VALIDATED":
        raise ValueError(f"검증을 통과한 수정안만 반영한다(지금 상태: {proposal['status']})")
    if (folder / "release.json").exists() or (folder / "rejection.json").exists():
        raise ValueError("이미 승인했거나 반려한 수정안이다")
    if proposal.get("ground_truth") and not passed(proposal["ground_truth"]):
        raise ValueError("독립 정답 검사에서 틀린 판정이 나온 수정안은 반영하지 않는다")
    if target.fingerprint() != proposal["base_fingerprint"]:
        raise ValueError("수정안을 만든 뒤 대상 코드가 바뀌었다. propose를 다시 실행한다")
    files = list(proposal["files"])
    for path in files:
        content = (folder / "files" / path).read_text(encoding="utf-8")
        if _sha(content) != proposal["files"][path]:
            raise ValueError(f"수정안 파일이 바뀌었다: {path}")
    for path in files:
        out = target.root / path
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text((folder / "files" / path).read_text(encoding="utf-8"), encoding="utf-8")
    release = {
        "release_id": f"release-{proposal['run_id']}",
        "status": "ACTIVE",
        "approved_by": by or "cli",
        "approved_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "files": files,
        "based_on": proposal["base_fingerprint"],
        "fingerprint_after": target.fingerprint(),
    }
    (folder / "release.json").write_text(
        json.dumps(release, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    if commit:
        git = ["git", "-C", str(target.root)]
        subprocess.run([*git, "add", "--", *files], check=True)
        message = f"feat(policies): 규정 패치 반영 ({proposal['run_id']})"
        subprocess.run([*git, "commit", "-m", message, "--", *files], check=True)
    return files


def reject(folder: Path, reason: str) -> None:
    """반려 사유를 남긴다(계획서: 반려 사례는 다음 평가 자료로 쓴다)."""
    if (folder / "release.json").exists():
        raise ValueError("이미 반영한 수정안이다")
    record = {"rejected_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "reason": reason}
    (folder / "rejection.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )


def load_state(folder: Path) -> AgentState:
    """저장한 수정안을 실행 상태로 되살린다(보고서를 다시 쓸 때)."""
    data = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    data["files"] = {
        path: (folder / "files" / path).read_text(encoding="utf-8") for path in data["files"]
    }
    return AgentState(**data)


def check_proposal(folder: Path, target: Target, truth: dict, runner: DockerRunner) -> dict:
    """저장한 수정안을 정답으로 검사하고 proposal.json과 report.md에 결과를 더한다."""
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
    runs = proposal.setdefault("validation_runs", [])
    record, path, text = validation_record(
        len(runs) + 1, "GROUND_TRUTH", started_at, now_utc(), passed(result), result
    )
    (folder / path).parent.mkdir(parents=True, exist_ok=True)
    (folder / path).write_text(text, encoding="utf-8")
    runs.append(record)
    (folder / "proposal.json").write_text(
        json.dumps(proposal, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    patch = (folder / "patch.diff").read_text(encoding="utf-8")
    (folder / "report.md").write_text(render_report(load_state(folder), patch), encoding="utf-8")
    return result
