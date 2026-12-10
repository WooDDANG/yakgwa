"""유지보수 실행의 결과 파일(reports/patches/<run_id>/): 변경 보고서와, 있으면 수정안.

- report.json: 변경 보고서(contracts/maintenance-report.schema.json). 끝난 실행마다 쓴다.
- logs/: 점검 결과와 연구 기록
- 수정안은 UNVALIDATED(표시 "수정 필요")와 FAILED(검증 실패)에만 있다(용어집). 그때만 쓴다.
  - proposal.json: 실행 상태 전체(변경, 경로, 모델 시도, 비용). 형식은 저장소
    루트 contracts/change-proposal.schema.json이 정한다.
  - patch.diff: 바꾼 파일의 차이(그 SHA-256이 proposal_hash), files/: 바꾼 파일의 새 내용

하네스는 수정안을 내는 데까지만 한다. 대상 파일을 쓰거나 커밋하지 않는다. 승인·반려와 반영은
#8의 BE와 별도 반영 작업이 맡는다(ADR-0005).
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from core.target import AI
from patcher.state import AgentState

REPORTS = AI.parent / "reports" / "patches"
FIX, REVIEW = "수정 필요", "검토 필요"
# 변경 항목의 표시 문구. 저장 값(status)은 그대로다. 코드 수정 갈래의 ESCALATED는 "수정 필요"다
STATUS_KO = {
    "UNVALIDATED": FIX,
    "VALIDATED": "검증 통과",  # 검증하던 때에 남은 실행
    "NO_CHANGE": "변경 없음",
    "ESCALATED": REVIEW,
    "FAILED": "검증 실패",
}
# 수정안이 있는 실행 결과(용어집). VALIDATED는 검증하던 때에 남은 실행을 읽을 때만 나온다
HAS_PROPOSAL = ("UNVALIDATED", "VALIDATED", "FAILED")
NO_PROPOSAL_KO = {
    "NO_CHANGE": "바꿀 규정 변경이 없어 수정안이 없다.",
    "ESCALATED": "검토할 변경만 있어 수정안이 없다. 까닭을 사람이 확인한다.",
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
    report = json.dumps(build_report(state), ensure_ascii=False, indent=1) + "\n"
    (folder / "report.json").write_text(report, encoding="utf-8")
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


ROUTE_KO = {"DATA": "데이터 수정", "CODE": "코드 수정 필요", "ESCALATE": "사람 확인"}
_HASH = re.compile(r"[0-9a-f]{64}")
MAX_LINE = 300  # 값·까닭 한 칸의 최대 길이(긴 오류 로그를 싣지 않는다)


def _short(text) -> str | None:
    """첫 줄만 짧게 남긴다. 비면 None."""
    lines = str(text if text is not None else "").strip().splitlines()
    if not lines:
        return None
    return lines[0] if len(lines[0]) <= MAX_LINE else f"{lines[0][:MAX_LINE]}…"


def _value(value) -> str | None:
    return _short(value) if isinstance(value, (str, int, float)) else None


def _before_after(state: AgentState, item_id: str) -> tuple[str | None, str | None]:
    """항목의 이전·현재: Delta v2의 값(값이 아니면 근거 발췌), 점검 결과 항목의 바뀐 줄."""
    for delta in state.regulation_deltas:
        if delta.get("id") != item_id:
            continue
        changes = delta.get("proposedChanges") or []
        before = ", ".join(filter(None, (_value(c.get("before")) for c in changes)))
        after = ", ".join(filter(None, (_value(c.get("after")) for c in changes)))
        if not after and delta.get("op") != "REMOVE":
            after = " ".join(e.get("excerpt", "") for e in delta.get("evidence") or [])
        return _short(before), _short(after)
    parts = item_id.split("/")
    if parts[0] != "check_result" or "logs/check-result.json" not in state.logs:
        return None, None
    report = json.loads(state.logs["logs/check-result.json"])
    item = report[parts[1]][int(parts[2])]
    hunks = item.get("hunks") or [item.get("change") or {}]
    removed = " ".join(line for h in hunks for line in h.get("removed") or [])
    added = " ".join(line for h in hunks for line in h.get("added") or [])
    return (
        _short(removed) or _value(item.get("old")),
        _short(added) or _value(item.get("new")) or _value(item.get("source_quote")),
    )


def _label(item: dict) -> str:
    if item["status"] == "ESCALATED" and item["route"] == "CODE":
        return FIX
    return STATUS_KO.get(item["status"], item["status"])


def _title(state: AgentState, labels: list[str]) -> str:
    """모델 제목이 없거나 변경 없음·검증 실패일 때는 코드가 만든다."""
    if state.status == "NO_CHANGE":
        return "규정 변경 없음"
    count = len(labels)
    if state.status == "FAILED":
        return f"규정 변경 {count}건: 수정안 검증 실패"
    if state.title:
        return state.title
    review = REVIEW in labels or not labels and state.status == "ESCALATED"
    return f"규정 변경 {count}건: {REVIEW if review else FIX}"


def build_report(state: AgentState) -> dict:
    """변경 보고서(contracts/maintenance-report.schema.json)."""
    # 의미 변화가 없다고 본 구간(NONE)은 출처 점검 내역에 있으므로 변경 목록에 넣지 않는다
    items = [i for i in state.delta_results if i["route"] != "NONE"]
    changes = []
    for item in items:
        previous, current = _before_after(state, item["id"])
        changes.append(
            {
                "id": item["target_rule_id"] or item["id"],
                "previous": previous,
                "current": current,
                "status": _label(item),
                "route": ROUTE_KO.get(item["route"], item["route"]),
                "reason": _short("; ".join(item["reasons"])),
                "logic_type": state.logic_types.get(item["id"]),
            }
        )
    counts = Counter(change["status"] for change in changes)
    summary = (
        f"변경 {len(changes)}건: " + ", ".join(f"{k} {v}건" for k, v in counts.items())
        if changes
        else "바꿀 규정 변경이 없다."
    )
    questions = [q for d in state.regulation_deltas for q in d.get("unresolvedQuestions") or []]
    risks = [r["risk"] for r in state.routes.values() if r.get("risk")]
    notes = [note for note in state.notes if not _HASH.search(note)]
    human = [line for line in map(_short, [*risks, *questions, *notes]) if line]
    if counts[REVIEW]:
        human.insert(0, f"{REVIEW} {counts[REVIEW]}건: 변경 목록의 까닭을 확인한다.")
    if state.status in HAS_PROPOSAL:
        next_step = "검증을 실행하지 않은 수정안이다. 사람이 내용을 확인해야 한다."
    else:
        next_step = NO_PROPOSAL_KO[state.status]
    diff = state.policy_diff if state.status in HAS_PROPOSAL else None
    return {
        **({"policy_diff": diff} if diff is not None else {}),
        "run_id": state.run_id,
        "title": _title(state, [c["status"] for c in changes]),
        "summary": summary,
        "changes": changes,
        "human_checks": human,
        "next_step": f"{next_step} 하네스는 대상 코드를 바꾸지 않았다.",
    }
