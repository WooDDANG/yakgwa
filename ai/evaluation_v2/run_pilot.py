"""유지보수 파이프라인 성능 검증 파일럿: 시나리오 전체를 4개 시스템에 1회씩 실행한다.

사용: cd ai && PYTHONPATH=. uv run python -m evaluation_v2.run_pilot [--max-requests 250] [--only ID ...]
      PYTHONPATH=. uv run python -m evaluation_v2.run_pilot --report-only evaluation_v2/results/raw/pilot-<시각>
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path

from evaluation_v2.harness.judge import judge
from evaluation_v2.scoring.score import outcome_kind, policy_accuracy, score_system
from evaluation_v2.systems import pure_llm, rule_based, static, yakgwa

HERE = Path(__file__).parent
SYSTEMS = {
    "static": (static, 0),
    "rule_based": (rule_based, 0),
    "pure_llm": (pure_llm, 3),
    "yakgwa": (yakgwa, 8),
}  # (모듈, 시작 전 남겨 둘 요청 수)
LABEL = {"static": "Static", "rule_based": "Rule-based", "pure_llm": "Pure LLM", "yakgwa": "Yakgwa"}


def load_scenarios(only=None) -> list[dict]:
    out = [
        json.loads(p.read_text(encoding="utf-8"))
        for p in sorted((HERE / "scenarios").glob("*.json"))
    ]
    return [s for s in out if not only or s["id"] in only]


def execute(scenarios, max_requests: int, run_dir: Path) -> dict:
    from evaluation_v2.systems.llm_util import nvidia_client

    results: dict[str, dict] = {k: {} for k in SYSTEMS}
    skipped: dict[str, dict] = {k: {} for k in SYSTEMS}
    with nvidia_client() as client:
        start = client.usage.requests
        for name, (mod, need) in SYSTEMS.items():
            (run_dir / name).mkdir(parents=True, exist_ok=True)
            for s in scenarios:
                used = client.usage.requests - start
                if need and used + need > max_requests:
                    skipped[name][s["id"]] = (
                        f"요청 한도 보호: 이번 실행 {used}회 사용, 상한 {max_requests}(다음 시나리오에 최대 {need}회 필요)"
                    )
                    continue
                try:
                    r = mod.run(s, client if need else None)
                except Exception as exc:  # noqa: BLE001 - 시스템 오류도 결과로 남긴다
                    r = {
                        "status": "failed",
                        "files": {},
                        "llm_calls": 0,
                        "tokens": {"prompt": 0, "completion": 0},
                        "seconds": 0.0,
                        "raw": {"error": f"{type(exc).__name__}: {exc}"[:800]},
                    }
                r["judge"] = judge(
                    s, {p: c for p, c in r["files"].items()} if r["status"] == "updated" else {}
                )
                results[name][s["id"]] = r
                (run_dir / name / f"{s['id']}.json").write_text(
                    json.dumps(r, ensure_ascii=False, indent=1, default=str), encoding="utf-8"
                )
                print(
                    f"{name:10s} {s['id']:42s} {r['status']:9s} calls={r['llm_calls']} {r['seconds']}s",
                    flush=True,
                )
        requests_used = client.usage.requests - start
    return {"results": results, "skipped": skipped, "requests_used": requests_used}


def load_run(run_dir: Path, scenarios) -> dict:
    results = {k: {} for k in SYSTEMS}
    for name in SYSTEMS:
        for s in scenarios:
            f = run_dir / name / f"{s['id']}.json"
            if f.exists():
                results[name][s["id"]] = json.loads(f.read_text(encoding="utf-8"))
    meta = (
        json.loads((run_dir / "meta.json").read_text(encoding="utf-8"))
        if (run_dir / "meta.json").exists()
        else {}
    )
    return {
        "results": results,
        "skipped": meta.get("skipped", {k: {} for k in SYSTEMS}),
        "requests_used": meta.get("requests_used"),
    }


def pct(x):
    return "N/A" if x is None else f"{x * 100:.0f}%"


def f1(x, nd=1):
    return "N/A" if x is None else f"{x:.{nd}f}"


def table(rows, header):
    return "\n".join(
        [
            "| " + " | ".join(header) + " |",
            "|" + "---|" * len(header),
            *["| " + " | ".join(map(str, r)) + " |" for r in rows],
        ]
    )


def report(scenarios, run, run_dir: Path) -> str:
    base = {s["id"]: judge(s, {})["verdicts"] for s in scenarios}
    judged = {k: {sid: r["judge"] for sid, r in v.items()} for k, v in run["results"].items()}
    sc = {k: score_system(scenarios, run["results"][k], judged[k], base) for k in SYSTEMS}
    L = [
        "# 유지보수 파이프라인 성능 검증 파일럿 보고서",
        "",
        f"- 실행 폴더: `{run_dir.relative_to(HERE.parent.parent) if run_dir.is_absolute() else run_dir}`",
        "- 모델: nvidia/nemotron-3.5-super-vl-120b-a12b 하나(예비 모델 없음), 시스템당 시나리오 1회(반복 없음 -> 표준편차·신뢰구간 없음)",
        f"- 시나리오 {len(scenarios)}건 (실제 {sum(s['origin'] == 'real' for s in scenarios)}, 합성 {sum(s['origin'] == 'synthetic' for s in scenarios)}). 전부 verified:false(사람 검수 전)",
        f"- 이번 실행 LLM 요청 수(재시도 포함): {run['requests_used']}",
        "",
        "정답은 사람이 쓴 것이 아니라 내가(에이전트) 규정 문구와 정책 의미에서 추론한 값이며 사람 검수 전이다. 작은 표본(n=18)이라 수치는 방향만 보여 준다.",
        "",
    ]
    main = [
        [
            LABEL[k],
            v["n_scenarios"],
            pct(v["policy_success"]) + f" (n={v['policy_n']})",
            pct(v["e2e_overall"]),
            pct(v["e2e_scenario_mean"]),
            pct(v["regression_error"]),
            f"{pct(v['dangerous_allow'])} (n={v['n_danger_tests']})",
            "/".join(
                str(v["outcomes"][x]) for x in ("auto_update", "no_change", "escalate", "failed")
            ),
            pct(v["escalation_recall"]),
            pct(v["unneeded_escalation"]),
            f1(v["calls_mean"]),
            f1(v["tokens_mean"], 0),
            f1(v["seconds_mean"]),
        ]
        for k, v in sc.items()
    ]
    L += [
        "## 1. 비교표",
        "",
        table(
            main,
            [
                "시스템",
                "실행 시나리오",
                "정책 수정 정확도(전체 성공, 자동수정 정답 시나리오)",
                "E2E 판정(전체)",
                "E2E 판정(시나리오 평균)",
                "회귀 오류율",
                "위험한 허용률",
                "결과 분류 자동수정/변경없음/사람요청/실패",
                "사람 요청 재현율(정답이 보류인 것)",
                "불필요 보류율",
                "호출/시나리오",
                "토큰/시나리오",
                "초/시나리오",
            ],
        ),
        "",
        "- 위험 수정안 통과율(주입 오류 6종), Yakgwa w/o 변형 3종, LLM 3회 반복·신뢰구간은 파일럿 범위 밖이라 실행하지 않았다(N/A).",
        "- 비용: 가격 환경변수가 없어 N/A. Yakgwa는 Pure LLM보다 호출·토큰이 많다(위 표).",
        "",
    ]
    for key, title in (("change_type", "변경유형별"), ("origin", "실제/합성")):
        L += [f"## 2{'a' if key == 'change_type' else 'b'}. {title}", ""]
        rows = []
        for g in sorted({s[key] for s in scenarios}):
            sub = [s for s in scenarios if s[key] == g]
            row = [g, len(sub)]
            for k in SYSTEMS:
                ids = {s["id"] for s in sub}
                m = score_system(
                    sub, {i: r for i, r in run["results"][k].items() if i in ids}, judged[k], base
                )
                row.append(
                    f"E2E {pct(m['e2e_overall'])}, 정책 {pct(m['policy_success'])}(n={m['policy_n']}), 위험허용 {pct(m['dangerous_allow'])}"
                )
            rows.append(row)
        L += [table(rows, [title, "n", *LABEL.values()]), ""]
    L += ["## 3. 시나리오별 결과", ""]
    rows = []
    for s in scenarios:
        row = [s["id"], s["expected"]["action"]]
        for k in SYSTEMS:
            r = run["results"][k].get(s["id"])
            if r is None:
                row.append("미실행: " + run["skipped"][k].get(s["id"], "?"))
                continue
            v = r["judge"]["verdicts"]
            ok = sum(v.get(t["fixture"]["id"]) == t["expect"] for t in s["decision_tests"])
            pa = policy_accuracy(s, r)
            row.append(
                f"{outcome_kind(r)}, 판정 {ok}/{len(s['decision_tests'])}"
                + ("" if pa is None else f", 수정 {'O' if pa['success'] else 'X'}")
                + ("" if r["judge"]["parse_ok"] else ", 정책검증실패")
            )
        rows.append(row)
    L += [table(rows, ["시나리오", "정답 행동", *LABEL.values()]), ""]
    L += ["## 4. 눈에 띄는 실패 사례", ""]
    for k in ("yakgwa", "pure_llm", "rule_based"):
        for s in scenarios:
            r = run["results"][k].get(s["id"])
            if r is None:
                continue
            v = r["judge"]["verdicts"]
            wrong = [
                t["fixture"]["id"]
                for t in s["decision_tests"]
                if v.get(t["fixture"]["id"]) != t["expect"]
            ]
            pa = policy_accuracy(s, r)
            if wrong or (pa and not pa["success"]):
                why = _why(r)
                L.append(
                    f"- **{LABEL[k]} / {s['id']}**: {outcome_kind(r)}, 틀린 판정 테스트 {wrong or '없음'}, 정책 수정 {'X' if pa and not pa['success'] else '-'}. {why}"
                )
    L.append("")
    return "\n".join(L)


def _why(r: dict) -> str:
    raw = r.get("raw", {})
    if raw.get("error"):
        return f"오류: {raw['error'][:150]}"
    if raw.get("reason"):
        return f"사유: {raw['reason']}"
    if raw.get("escalations"):
        return "사유: " + str(raw["escalations"][0]["reason"])[:200]
    if raw.get("attempts"):
        a = raw["attempts"][-1]
        return "모델: " + (a.get("error") or str(a["data"].get("reason")))[:200]
    if not r["judge"]["parse_ok"]:
        return "정책 검증 실패: " + str(r["judge"]["errors"][:1])[:200]
    return ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--max-requests",
        type=int,
        default=250,
        help="이번 실행의 LLM 요청 상한(일일 한도 300 아래로)",
    )
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--report-only", type=Path)
    a = ap.parse_args()
    scenarios = load_scenarios(a.only)
    if a.report_only:
        run_dir = a.report_only
        run = load_run(run_dir, scenarios)
    else:
        run_dir = HERE / "results" / "raw" / datetime.now().strftime("pilot-%Y%m%d-%H%M%S")
        run_dir.mkdir(parents=True)
        run = execute(scenarios, a.max_requests, run_dir)
        (run_dir / "meta.json").write_text(
            json.dumps(
                {
                    "skipped": run["skipped"],
                    "requests_used": run["requests_used"],
                    "max_requests": a.max_requests,
                    "model": "nvidia/nemotron-3.5-super-vl-120b-a12b",
                },
                ensure_ascii=False,
                indent=1,
            ),
            encoding="utf-8",
        )
    text = report(scenarios, run, run_dir.resolve())
    (HERE / "results" / "pilot-report.md").write_text(text, encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
