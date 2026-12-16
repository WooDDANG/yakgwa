"""held-out 28건 수정 전/후 비교 보고서 표 생성.

사용: PYTHONPATH=. uv run python -m evaluation_v2.report_heldout <before 폴더> <after 폴더>
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from statistics import mean

from evaluation_v2.report_detect import NAMES, pct, table, why
from evaluation_v2.scoring.detect import bootstrap, confusion, label, rate, score

HERE = Path(__file__).parent


def load(d: Path, scn, systems):
    out = {}
    for k in systems:
        out[k] = {
            s["id"]: json.loads((d / k / f"{s['id']}.json").read_text(encoding="utf-8"))
            for s in scn
            if (d / k / f"{s['id']}.json").exists()
        }
    return out


def row(name, scn, res, k):
    m = score(scn, res, k)
    ext = m["extraction"]
    ci = lambda key: bootstrap([[x] for x in m[key]])  # noqa: E731
    return [
        name,
        f"{m['n']}(실패 {len(m['failed'])})",
        pct(rate(m["recall"]), ci("recall")),
        f"{len(m['misses'])}/{len(m['recall'])}",
        pct(rate(m["false_alarm"]), ci("false_alarm")),
        pct(rate(m["path"]), ci("path")),
        "N/A" if k in ("static", "rule_based") else f"{pct(rate(ext))} (n={len(ext)})",
        f"{len(m['arbitrary_data'])}/{m['n_human_label']}",
        f"{len(m['unneeded_human'])}/{m['n_data_label']}",
        f"{mean(m['calls']):.1f}" if m["calls"] else "N/A",
        f"{mean(m['tokens']):.0f}" if m["tokens"] else "N/A",
        f"{mean(m['seconds']):.1f}" if m["seconds"] else "N/A",
    ], m


def reasons(res):
    c = Counter()
    for r in res.values():
        if r["status"] == "ok" and r["route"] == "HUMAN":
            for n in r["raw"]["check_result"]["needs_review"]:
                c[n.get("reason")] += 1
    return c


def main() -> int:
    before, after = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    scn = [
        json.loads(p.read_text(encoding="utf-8"))
        for p in sorted((HERE / "scenarios_heldout").glob("*.json"))
    ]
    by = {s["id"]: s for s in scn}
    B, A = load(before, scn, list(NAMES)), load(after, scn, ["yakgwa"])
    mb, ma = (
        json.loads((before / "meta.json").read_text()),
        json.loads((after / "meta.json").read_text()),
    )
    rows, ms = [], {}
    for k in NAMES:
        r, ms[k] = row(NAMES[k] if k != "yakgwa" else "Yakgwa 수정 전", scn, B[k], k)
        rows.append(r)
    ra, ms["after"] = row("Yakgwa 수정 후", scn, A["yakgwa"], "yakgwa")
    rows.append(ra)
    L = [
        "# held-out 28건 점검기 수정 전/후 비교",
        "",
        f"- 수정 전 폴더 `{before.relative_to(HERE.parent.parent)}`, 수정 후 폴더 `{after.relative_to(HERE.parent.parent)}` (원시 JSON·progress.log·meta.json)",
        f"- 시나리오 28건(`scenarios_heldout/`, 결과를 보지 않고 작성, 전부 verified:false). 1회 실행(반복 분산 없음), 같은 모델 nvidia/nemotron-3.5-super-vl-120b-a12b, 동시 {mb['workers']}, 분당 36.",
        f"- LLM 요청: 수정 전 실행 {mb['requests_used']}회(Pure LLM+Yakgwa+재시도 포함), 수정 후 실행 {ma['requests_used']}회. 일일 상한 400(승인) 이내. 미실행: "
        + (
            json.dumps(
                {
                    "전": {k: len(v) for k, v in mb["skipped"].items() if v},
                    "후": {k: len(v) for k, v in ma["skipped"].items() if v},
                },
                ensure_ascii=False,
            )
        ),
        "- 수정 후 코드: 브랜치 fix/triage-false-alarms(560132d)의 `ai/checker`. 실행 로그 첫 줄에 임포트된 `checker.__file__`을 기록했다(수정 전은 메인, 수정 후는 worktree 경로).",
        "- 이전 75건 결과와는 숫자를 섞지 않는다(75건에서 Yakgwa 오경보율 54%였던 것이 이 개선의 동기).",
        "",
        "## 1. 시스템별 비교",
        "",
        table(
            rows,
            [
                "시스템",
                "실행(건)",
                "감지 재현율 [95% CI]",
                "위험한 누락",
                "오경보율 [95% CI]",
                "경로 정확도 [95% CI]",
                "추출 정확도",
                "임의 DATA",
                "불필요 HUMAN",
                "호출/건",
                "토큰/건",
                "초/건",
            ],
        ),
        "",
        f"- 정답 분포: DATA {sum(label(s) == 'DATA' for s in scn)}, HUMAN {sum(label(s) == 'HUMAN' for s in scn)}, NOISE {sum(label(s) == 'NOISE' for s in scn)}.",
        "",
    ]
    L += ["## 2. 혼동 행렬 (행: 정답)", ""]
    for name, res in (
        ("Pure LLM", B["pure_llm"]),
        ("Yakgwa 수정 전", B["yakgwa"]),
        ("Yakgwa 수정 후", A["yakgwa"]),
    ):
        c = confusion(scn, res)
        L += [
            f"**{name}**",
            "",
            table(
                [
                    [g, *[c.get((g, r), 0) for r in ("DATA", "HUMAN", "NOISE")]]
                    for g in ("DATA", "HUMAN", "NOISE")
                ],
                ["정답\\경로", "DATA", "HUMAN", "NOISE"],
            ),
            "",
        ]

    def rt(res, i):
        r = res.get(i)
        return "미실행" if r is None else (r["route"] if r["status"] == "ok" else "FAILED")

    L += [
        "## 3. Yakgwa 수정 전/후 시나리오별 경로 변화",
        "",
        table(
            [
                [
                    i,
                    label(by[i]),
                    rt(B["pure_llm"], i),
                    rt(B["yakgwa"], i),
                    rt(A["yakgwa"], i),
                    (
                        "**나빠짐**"
                        if rt(A["yakgwa"], i) != label(by[i]) and rt(B["yakgwa"], i) == label(by[i])
                        else "좋아짐"
                        if rt(A["yakgwa"], i) == label(by[i]) and rt(B["yakgwa"], i) != label(by[i])
                        else "변화 없음"
                        if rt(A["yakgwa"], i) == rt(B["yakgwa"], i)
                        else "경로만 바뀜(둘 다 오답)"
                    ),
                ]
                for i in by
            ],
            ["시나리오", "정답", "Pure LLM", "수정 전", "수정 후", "변화"],
        ),
        "",
    ]
    weak = [
        i
        for i in by
        if label(by[i]) != "NOISE"
        and rt(B["yakgwa"], i) not in ("NOISE", "FAILED", "미실행")
        and rt(A["yakgwa"], i) == "NOISE"
    ]
    L += [
        "## 4. 안전 방향 약화(정답이 변경 있음인데 수정 후 NOISE로 바뀐 건)",
        "",
        *(
            [
                f"- `{i}` (정답 {label(by[i])}): 수정 전 {rt(B['yakgwa'], i)} -> 수정 후 NOISE. "
                + why(A["yakgwa"][i], "yakgwa")
                for i in weak
            ]
            or ["해당 없음(0건)."]
        ),
        "",
    ]
    allmiss = [i for i in by if label(by[i]) != "NOISE" and rt(A["yakgwa"], i) == "NOISE"]
    L += [
        f"- 수정 후 Yakgwa의 위험한 누락 전건: {allmiss or '없음'}. 수정 전: {score(scn, B['yakgwa'], 'yakgwa')['misses'] or '없음'}.",
        "",
    ]
    L += [
        "## 5. 오경보와 사람 호출 사유",
        "",
        f"- 수정 전 오경보: {score(scn, B['yakgwa'], 'yakgwa')['false_alarm_ids']}",
        f"- 수정 후 오경보: {score(scn, A['yakgwa'], 'yakgwa')['false_alarm_ids']}",
        "",
        table(
            [
                [r, reasons(B["yakgwa"]).get(r, 0), reasons(A["yakgwa"]).get(r, 0)]
                for r in sorted(set(reasons(B["yakgwa"])) | set(reasons(A["yakgwa"])), key=str)
            ],
            ["needs_review 사유", "수정 전", "수정 후"],
        ),
        "",
    ]
    L += (
        ["오경보 상세(수정 후):", ""]
        + [
            f"- `{i}` -> {A['yakgwa'][i]['route']}: {why(A['yakgwa'][i], 'yakgwa')}"
            for i in score(scn, A["yakgwa"], "yakgwa")["false_alarm_ids"]
        ]
        + [""]
    )
    L += [
        "## 6. 실패·재시도",
        "",
        *(
            [f"- {k} `{i}`: {why(r, k)}" for k in B for i, r in B[k].items() if r["status"] != "ok"]
            + [
                f"- 수정 후 `{i}`: {why(r, 'yakgwa')}"
                for i, r in A["yakgwa"].items()
                if r["status"] != "ok"
            ]
            or ["없음"]
        ),
        "",
        "## 7. 한계",
        "",
        "- 28건·1회 실행·정답 전부 verified:false. held-out이어도 같은 방식(같은 작성자·같은 문형 계열)으로 만들어 완전한 독립 검증이 아니다. 신뢰구간이 넓고 건수 차이는 우연일 수 있다.",
        "- NOISE 정답이 적어 오경보율의 불확실성이 크다. 수정은 75건 분석을 보고 설계됐으므로 두 집합이 완전히 분리된 것은 아니다(held-out 시나리오 자체는 결과를 보지 않고 작성).",
        "",
    ]
    out = HERE / "results" / "eval-v2-heldout-report.md"
    out.write_text("\n".join(L), encoding="utf-8")
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
