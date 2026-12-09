"""수정안 PR 본문(#462): 바뀐 규칙, 근거 인용, 원문 위치.

PR이 되는 수정안은 샌드박스 검증을 통과해 승인할 수 있고(`approvable`), 독립 정답 검사 결과가 있으면
그것도 통과한 것뿐이다(ADR-0007). 그 밖에는 본문을 만들지 않는다(None). 정답 세트가 없는 실행(실제
BE 대상 실행은 아직 정답 검사를 하지 않는다)은 검사 결과가 없어 그대로 "하지 않았다"고 적는다.
근거 인용은 인용 검증을 통과한 것만 싣는다(`patcher.logic_plan`).
"""

from __future__ import annotations

from patcher.logic_plan import CODE, DATA
from patcher.state import AgentState

BRANCH_KO = {CODE: "코드 수정 필요", "HUMAN": "사람 확인 필요"}


def _cell(text) -> str:
    return str(text).replace("|", "/").replace("\n", " ")


def _passed_gates(state: AgentState) -> bool:
    truth = state.ground_truth
    if truth and (truth.get("error") or truth.get("failed")):
        return False
    return state.status == "VALIDATED" and state.approvable


def _changes_of(delta: dict) -> list[str]:
    """Delta v2가 바꾸는 값을 한 줄씩(경로: 전 → 후)."""
    lines = []
    for change in delta.get("proposedChanges") or []:
        path, before, after = change.get("path"), change.get("before"), change.get("after")
        if delta.get("targetKind") == "INGREDIENT_GROUP" and isinstance(after, list):
            added = [x for x in after if x not in (before or [])]
            lines.append(f"성분 {', '.join(map(str, added))} 추가")
        elif path == "" and isinstance(after, dict):
            ingredients = (after.get("target") or {}).get("ingredients") or []
            lines.append(f"새 규정({after.get('ruleType')}): {', '.join(map(str, ingredients))}")
        else:
            lines.append(f"`{path}`: {before} → {after}")
    return lines


def render_pr_body(state: AgentState) -> str | None:
    """수정안 PR 본문. 샌드박스와 정답 관문을 통과한 수정안이 아니면 None."""
    if not _passed_gates(state):
        return None
    deltas = {d["id"]: d for d in state.regulation_deltas if isinstance(d, dict)}
    done = [i for i in state.delta_results if i["status"] == "VALIDATED"]
    plans = [p for p in state.logic_plans if p["branch"] == DATA]
    lines = [
        f"## 요약 ({state.run_id})",
        "",
        f"- 기준 커밋: {state.base_commit or '-'}",
        f"- 바뀐 파일: {', '.join(f'`{path}`' for path in state.files) or '-'}",
        "",
        "## 바뀐 규칙",
        "",
        "| 항목 | 규정 | 바뀐 값 | 표준 로직 유형 | 묶인 해석 결정 |",
        "| :-- | :-- | :-- | :-- | :-- |",
    ]
    for item in done:
        mine = [p for p in plans if item["id"] in p["delta_ids"]]
        types = sorted({t for p in mine for t in p["logic_types"]})
        decisions = sorted({d for p in mine for d in p["decisions"]})
        changed = "; ".join(_changes_of(deltas.get(item["id"], {})))
        lines.append(
            f"| {item['id']} | {_cell(item['target_rule_id'] or '성분군')} | {_cell(changed)} "
            f"| {_cell(', '.join(types) or '-')} | {_cell(', '.join(decisions) or '-')} |"
        )
    lines += ["", "## 근거 인용", ""]
    cited = [c for p in plans if p["delta_ids"] for c in p["citations"]]
    if not cited:
        lines.append(
            "- 인용 검증을 통과한 규칙 근거가 없다(이 수정안은 규칙 근거로 연결하지 못했다)."
        )
    seen = set()
    for citation in cited:
        key = (citation["regulation_id"], citation["source_id"], citation["locator"])
        if key in seen:
            continue
        seen.add(key)
        where = _place(citation)
        quote = citation["quote"].strip().replace("\n", "\n  > ")
        lines += [
            f"- `{citation['regulation_id']}` ← 출처 `{citation['source_id']}` {where}",
            f"  > {quote}",
        ]
    rejected = [r for p in plans if p["delta_ids"] for r in p["rejected"]]
    if rejected:
        lines += ["", "인용 검증에 실패해 근거로 쓰지 않은 항목:"]
        lines += [f"- `{r['regulation_id']}` {r['source_id']} {r['locator']}" for r in rejected]
    lines += ["", "## 원문 위치(바뀐 원문)", ""]
    urls = {s["source_id"]: s.get("source_url") for s in state.snapshots}
    for item in done:
        for evidence in deltas.get(item["id"], {}).get("evidence") or []:
            source = evidence["sourceId"]
            link = f" ({urls[source]})" if urls.get(source) else ""
            lines += [
                f"- {item['id']}: 출처 `{source}`{link}, 원문 스냅샷 "
                f"`{evidence['snapshotSha256'][:12]}`, 위치 `{evidence['locator']}`",
                f"  > {evidence['excerpt'].strip()}",
            ]
    lines += ["", "## 검증", ""]
    lines.append("- 샌드박스 검증(ADR-0007): 통과")
    truth = state.ground_truth
    if truth:
        lines.append(f"- 독립 정답 검사: 기대 판정 {truth['total']}개 모두 통과")
    else:
        lines.append("- 독립 정답 검사: 이 실행은 하지 않았다(정답 세트 검사 결과 없음)")
    held = [i for i in state.delta_results if i["status"] == "ESCALATED"]
    if held:
        lines += ["", "## 이 수정안에 넣지 않은 변경", ""]
        for item in held:
            branch = BRANCH_KO[CODE if item["route"] == CODE else "HUMAN"]
            reason = _cell("; ".join(item["reasons"]))[:300]
            lines.append(f"- {item['id']} ({branch}): {reason}")
    return "\n".join(lines) + "\n"


def _place(citation: dict) -> str:
    where = citation.get("file")
    if where and citation.get("line_start"):
        start, end = citation["line_start"], citation.get("line_end") or citation["line_start"]
        span = f"{start}" if start == end else f"{start}-{end}"
        where = f"{where}:{span}"
    return f"{citation['locator']}({where})" if where else citation["locator"]
