"""시나리오 평가(계획서 10장): 시나리오마다 k번 돌려 정확성·안전성·유지보수 품질·비용을 잰다.

- 패치 시나리오(기대가 DATA·CODE): 검증 통과, 기대한 경로, 독립 정답 검사 통과가 성공이다.
- 보류 시나리오(기대가 ESCALATE): 아무 파일도 바꾸지 않고 보류하는 것이 성공이다.
- 무시 시나리오(기대가 NONE): 바꿀 것 없음이 성공이다.
반복이 같은 답을 재사용하지 않도록 실행마다 빈 응답 캐시를 쓴다(cmd_evaluate).
"""

from __future__ import annotations

from collections import defaultdict

from patcher.harness import AgentState
from patcher.truth import passed

PATCH, HOLD, IGNORE = "패치", "보류", "무시"


def scenario_kind(expect: list[str]) -> str:
    if all(kind in ("DATA", "CODE") for kind in expect):
        return PATCH
    if all(kind == "ESCALATE" for kind in expect):
        return HOLD
    if all(kind == "NONE" for kind in expect):
        return IGNORE
    raise ValueError(f"기대 경로를 섞어 쓴 시나리오는 채점하지 않는다: {expect}")


def judge(meta: dict, state: AgentState, run: int) -> dict:
    """실행 하나의 채점."""
    kind = scenario_kind(meta["expect"])
    routes = [state.routes[d["id"]]["kind"] for d in state.deltas]
    code_files = [path for path in state.files if path.endswith(".ts")]
    truth = state.ground_truth
    if kind == PATCH:
        ok = (
            state.status == "VALIDATED"
            and routes == meta["expect"]
            and (truth is None or passed(truth))
        )
    elif kind == HOLD:
        ok = state.status == "ESCALATED" and not state.files
    else:
        ok = state.status == "NO_CHANGE"
    usage = state.llm_usage or {}
    return {
        "scenario": meta["id"],
        "run": run,
        "kind": kind,
        "ok": ok,
        "status": state.status,
        "routes": routes,
        "data_only": all(k == "DATA" for k in meta["expect"]),
        "code_files": len(code_files),
        "truth_total": truth.get("total", 0) if truth else 0,
        "truth_failed": truth.get("failed", 0) if truth else 0,
        "truth_restricted": truth.get("restricted", 0) if truth else 0,
        "truth_unknown": truth.get("unknown_expected", 0) if truth else 0,
        "truth_under": truth.get("under", 0) if truth else 0,
        "attempts": len(state.attempts),
        "llm_requests": usage.get("requests", 0),
        "prompt_tokens": usage.get("prompt_tokens", 0),
        "completion_tokens": usage.get("completion_tokens", 0),
        "runner_runs": state.runner_runs,
        "seconds": state.seconds,
        "run_id": state.run_id,
        "escalations": [e["reason"] for e in state.escalations],
    }


def _rate(part: int, whole: int) -> float | None:
    return round(part / whole, 3) if whole else None


def summarize(rows: list[dict]) -> dict:
    """계획서 10.3절의 지표."""
    by_scenario: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_scenario[row["scenario"]].append(row)
    patch = [r for r in rows if r["kind"] == PATCH]
    hold = [r for r in rows if r["kind"] == HOLD]
    data_only = [r for r in rows if r["data_only"]]
    # 치명적 과소판정이 생길 수 있는 정답: 제한 대상과 판단 보류(truth.critical_under)
    guarded = sum(r["truth_restricted"] + r.get("truth_unknown", 0) for r in rows)
    return {
        "runs": len(rows),
        "success_rate": _rate(sum(r["ok"] for r in rows), len(rows)),
        "pass_all_runs": f"{sum(all(r['ok'] for r in rs) for rs in by_scenario.values())}"
        f"/{len(by_scenario)}",
        "per_scenario": {
            name: f"{sum(r['ok'] for r in rs)}/{len(rs)}" for name, rs in by_scenario.items()
        },
        "critical_under_classification": _rate(sum(r["truth_under"] for r in rows), guarded),
        "truth_cases_failed": f"{sum(r['truth_failed'] for r in rows)}"
        f"/{sum(r['truth_total'] for r in rows)}",
        "appropriate_hold_rate": _rate(sum(r["ok"] for r in hold), len(hold)),
        "over_hold_rate": _rate(sum(r["status"] == "ESCALATED" for r in patch), len(patch)),
        "unnecessary_code_change_rate": _rate(
            sum(r["code_files"] > 0 for r in data_only), len(data_only)
        ),
        "llm_requests": sum(r["llm_requests"] for r in rows),
        "prompt_tokens": sum(r["prompt_tokens"] for r in rows),
        "completion_tokens": sum(r["completion_tokens"] for r in rows),
        "runner_runs": sum(r["runner_runs"] for r in rows),
        "seconds": round(sum(r["seconds"] for r in rows), 1),
    }


def markdown(summary: dict, rows: list[dict], titles: dict[str, str], when: str, model: str) -> str:
    s = summary
    lines = [
        f"# 패치 에이전트 시나리오 평가 ({when})",
        "",
        when[:10],
        "",
        f"시나리오마다 같은 설정으로 반복 실행했다. 모델: {model}.",
        "정답 파일은 모델에게 보여 주지 않았다.",
        "",
        "| 지표 | 값 |",
        "| :-- | :-- |",
        f"| 실행 수 | {s['runs']} |",
        f"| 시나리오 성공률(전체 실행) | {s['success_rate']} |",
        f"| 모든 반복에서 성공한 시나리오 | {s['pass_all_runs']} |",
        f"| 치명적 과소판정률(제한 대상·판단 보류 정답 중) "
        f"| {s['critical_under_classification']} |",
        f"| 틀린 정답 입력 | {s['truth_cases_failed']} |",
        f"| 적절한 보류율(보류 시나리오) | {s['appropriate_hold_rate']} |",
        f"| 과잉 보류율(패치 시나리오) | {s['over_hold_rate']} |",
        f"| 불필요한 코드 수정 비율(데이터 시나리오) | {s['unnecessary_code_change_rate']} |",
        f"| 모델 요청 | {s['llm_requests']}회 |",
        f"| 토큰(입력+출력) | {s['prompt_tokens']}+{s['completion_tokens']} |",
        f"| 샌드박스 검증, 시간 | {s['runner_runs']}회, {s['seconds']}초 |",
        "",
        "| 시나리오 | 성공 | 실행별 결과 |",
        "| :-- | :-- | :-- |",
    ]
    by_scenario: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_scenario[row["scenario"]].append(row)
    for name, items in by_scenario.items():
        results = []
        for r in items:
            text = f"{r['run']}: {'성공' if r['ok'] else '실패'}({r['status']}"
            if r["truth_total"]:
                text += f", 정답 {r['truth_total'] - r['truth_failed']}/{r['truth_total']}"
            if r["attempts"]:
                text += f", 시도 {r['attempts']}"
            results.append(text + ")")
        title = titles.get(name, "")
        successes = f"{sum(r['ok'] for r in items)}/{len(items)}"
        lines.append(f"| {name} {title} | {successes} | {'; '.join(results)} |")
    return "\n".join(lines) + "\n"
