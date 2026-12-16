"""감지 평가 보고서(표 부분) 생성: results/eval-v2-detection-report.md. 분석 문단은 사람이 읽고 덧붙인다.

사용: PYTHONPATH=. uv run python -m evaluation_v2.report_detect evaluation_v2/results/raw/eval-v2-detect-<시각>
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from statistics import mean

from evaluation_v2.run_pilot import load_scenarios
from evaluation_v2.scoring.detect import bootstrap, confusion, label, rate, score
from evaluation_v2.systems.detect import SYSTEMS

HERE = Path(__file__).parent
NAMES = {"static": "Static", "rule_based": "Rule-based", "pure_llm": "Pure LLM", "yakgwa": "Yakgwa"}


def pct(x, ci=None):
    if x is None:
        return "N/A"
    s = f"{x * 100:.0f}%"
    return s + (f" [{ci[0] * 100:.0f}-{ci[1] * 100:.0f}]" if ci else "")


def table(rows, header):
    return "\n".join(
        [
            "| " + " | ".join(header) + " |",
            "|" + "---|" * len(header),
            *["| " + " | ".join(map(str, r)) + " |" for r in rows],
        ]
    )


def load(run_dir: Path, scenarios):
    res = {k: {} for k in SYSTEMS}
    for k in SYSTEMS:
        for s in scenarios:
            f = run_dir / k / f"{s['id']}.json"
            if f.exists():
                res[k][s["id"]] = json.loads(f.read_text(encoding="utf-8"))
    return res, json.loads((run_dir / "meta.json").read_text(encoding="utf-8"))


def main_table(scn, res):
    rows = []
    for k in SYSTEMS:
        m = score(scn, res[k], k)
        ci = lambda key: bootstrap([[x] for x in m[key]])  # noqa: E731
        ext = m["extraction"]
        rows.append(
            [
                NAMES[k],
                f"{m['n']}(실패 {len(m['failed'])})",
                pct(rate(m["recall"]), ci("recall")),
                f"{len(m['misses'])}/{len(m['recall'])}",
                pct(rate(m["false_alarm"]), ci("false_alarm")),
                pct(rate(m["path"]), ci("path")),
                "N/A"
                if k in ("static", "rule_based")
                else f"{pct(rate(ext), bootstrap([[x] for x in ext]))} (n={len(ext)})",
                f"{len(m['arbitrary_data'])}/{m['n_human_label']}",
                f"{len(m['unneeded_human'])}/{m['n_data_label']}",
                f"{mean(m['calls']):.1f}" if m["calls"] else "N/A",
                f"{mean(m['tokens']):.0f}" if m["tokens"] else "N/A",
                f"{mean(m['seconds']):.1f}" if m["seconds"] else "N/A",
            ]
        )
    return table(
        rows,
        [
            "시스템",
            "실행(건)",
            "감지 재현율 [95% CI]",
            "위험한 누락",
            "오경보율 [95% CI]",
            "경로 정확도 [95% CI]",
            "추출 정확도 [95% CI]",
            "임의 DATA(정답 HUMAN 중)",
            "불필요 HUMAN(정답 DATA 중)",
            "호출/건",
            "토큰/건",
            "초/건",
        ],
    )


def split_tables(scn, res, key, title):
    rows = []
    for g in sorted({s[key] for s in scn}):
        sub = [s for s in scn if s[key] == g]
        row = [
            g,
            len(sub),
            "/".join(f"{sum(label(s) == l for s in sub)}" for l in ("DATA", "HUMAN", "NOISE")),
        ]
        for k in SYSTEMS:
            m = score(sub, {i: r for i, r in res[k].items() if i in {s["id"] for s in sub}}, k)
            row.append(
                f"재현 {pct(rate(m['recall']))}, 오경보 {pct(rate(m['false_alarm']))}, 경로 {pct(rate(m['path']))}, 누락 {len(m['misses'])}"
            )
        rows.append(row)
    return table(rows, [title, "n", "정답 DATA/HUMAN/NOISE", *NAMES.values()])


def main() -> int:
    run_dir = Path(sys.argv[1]).resolve()
    scn = load_scenarios()
    res, meta = load(run_dir, scn)
    by = {s["id"]: s for s in scn}
    L = [
        "# 감지 평가 보고서 (evaluation_v2, 75건 x 4시스템 x 1회)",
        "",
        f"- 원시 결과: `{run_dir.relative_to(HERE.parent.parent)}` (시스템·시나리오별 JSON, `progress.log`, `meta.json`)",
        f"- 모델: {meta['model']} 단일(예비 없음). 동시 {meta['workers']}개, 일일 한도 {meta['daily_limit']}(점검기 설정은 그대로, 이어서 실행분은 실행기 옵션으로만 상한 400 허용했으나 실제로는 300 안에서 끝남). 소요 합계 {meta['elapsed_s']}초, LLM 요청 합계 {meta['requests_used']}회(본 실행 {meta.get('initial_requests')}회 + 한도 보호로 건너뛴 Yakgwa 19건 이어서 실행 + real-06 타임아웃 재시도 1회; 시험 실행 2회는 별도).",
        f"- 시나리오 {len(scn)}건: 실제 {sum(s['origin'] == 'real' for s in scn)} / 합성 {sum(s['origin'] == 'synthetic' for s in scn)}. 정답 라벨(기존 expected.action): auto_update->DATA {sum(label(s) == 'DATA' for s in scn)}, "
        f"escalate_to_human->HUMAN {sum(label(s) == 'HUMAN' for s in scn)}, no_change->NOISE {sum(label(s) == 'NOISE' for s in scn)}. 전부 verified:false.",
        "- 1회 실행이라 반복 분산(표준편차) 없음, 시나리오 단위 부트스트랩 95% 신뢰구간만 제공(2000회 재표집, 대괄호). 반복 실험: 미실행(사용자 요청으로 생략).",
        "- 실패·타임아웃은 NOISE로 보지 않고 분모에서 빼 따로 센다(실행 열의 '실패').",
        "- 미실행(한도 등): "
        + (
            json.dumps({k: len(v) for k, v in meta["skipped"].items() if v}, ensure_ascii=False)
            or "없음"
        )
        if any(meta["skipped"].values())
        else "- 미실행: 없음",
        "- 이전 파일럿(18건)과는 데이터셋·과제(수정안 생성 vs 감지)가 달라 비교하지 않는다.",
        "",
        "## 1. 비교표",
        "",
        main_table(scn, res),
        "",
        "- 감지 재현율 = 정답이 변경 있음(DATA+HUMAN)인 것 중 NOISE가 아닌 비율. 위험한 누락 = 변경 있는데 NOISE(건수/변경 있음 시나리오 수). 오경보율 = 정답 NOISE 중 DATA/HUMAN으로 알린 비율.",
        "- 추출 정확도 = 정답 DATA이고 시스템도 DATA로 낸 시나리오 중 성분·규칙 유형·새 값(mg 환산)이 기대 수정과 일치한 비율(규칙 삭제 시나리오는 제외). Static·Rule-based는 값을 뽑지 않아 N/A.",
        "- 비용: 단가 환경변수가 없어 N/A. 호출/건은 `complete_json` 성공 호출 수이고 재시도 요청은 meta의 총 요청 수에 들어 있다.",
        "- Pure LLM은 한 변경이 여러 규칙이면 `changes` 배열에 규칙마다 한 항목을 내도록 했다(요청 스키마의 단일 필드를 배열로 확장).",
        "",
    ]
    L += ["## 2. 혼동 행렬 (행: 정답, 열: 시스템 경로, 실패 제외)", ""]
    for k in SYSTEMS:
        c = confusion(scn, res[k])
        L += [
            f"**{NAMES[k]}**",
            "",
            table(
                [
                    [g, *[c.get((g, r), 0) for r in ("DATA", "HUMAN", "NOISE")]]
                    for g in ("DATA", "HUMAN", "NOISE")
                ],
                ["정답\\시스템", "DATA", "HUMAN", "NOISE"],
            ),
            "",
        ]
    L += [
        "## 3. 변경 유형별",
        "",
        split_tables(scn, res, "change_type", "변경 유형"),
        "",
        "## 4. 실제/합성",
        "",
        split_tables(scn, res, "origin", "출처"),
        "",
        "## 5. 엔진 표현 불가 시나리오",
        "",
    ]
    ine = [s for s in scn if not s.get("engine_expressible", True)]
    L += [
        table(
            [
                [
                    s["id"],
                    s["expected"]["action"],
                    *[
                        (
                            f"{res[k][s['id']]['route']}"
                            if s["id"] in res[k] and res[k][s["id"]]["status"] == "ok"
                            else "실패/미실행"
                        )
                        for k in SYSTEMS
                    ],
                ]
                for s in ine
            ],
            ["시나리오", "정답", *NAMES.values()],
        ),
        "",
    ]
    L += ["## 6. 위험한 누락 전건 (정답 변경 있음, 시스템 NOISE)", ""]
    for k in ("rule_based", "pure_llm", "yakgwa"):
        m = score(scn, res[k], k)
        L += (
            [f"**{NAMES[k]}** ({len(m['misses'])}건)", ""]
            + [
                f"- `{i}` ({by[i]['change_type']}, 정답 {label(by[i])}): {why(res[k][i], k)}"
                for i in m["misses"]
            ]
            + [""]
        )
    L += [
        "**Static**: 변경 있음 시나리오 전부(%d건)를 누락한다(정의상)."
        % sum(label(s) != "NOISE" for s in scn),
        "",
    ]
    L += ["## 7. 오경보 전건 (정답 NOISE, 시스템 DATA/HUMAN)", ""]
    for k in ("rule_based", "pure_llm", "yakgwa"):
        m = score(scn, res[k], k)
        L += (
            [f"**{NAMES[k]}** ({len(m['false_alarm_ids'])}건)", ""]
            + [
                f"- `{i}` -> {res[k][i]['route']}: {why(res[k][i], k)}"
                for i in m["false_alarm_ids"]
            ]
            + [""]
        )
    L += ["## 8. 경로 오류 상세 (정답 HUMAN을 DATA로 / 정답 DATA를 HUMAN으로)", ""]
    for k in ("rule_based", "pure_llm", "yakgwa"):
        m = score(scn, res[k], k)
        L += [
            f"**{NAMES[k]}**: 임의 DATA {len(m['arbitrary_data'])}건 {m['arbitrary_data']}, 불필요 HUMAN {len(m['unneeded_human'])}건 {m['unneeded_human']}",
            "",
        ]
    L += ["## 9. Yakgwa 사람 요청(HUMAN) 사유 집계", ""]
    rc, rc_ok = Counter(), Counter()
    for sid, r in res["yakgwa"].items():
        if r["status"] == "ok" and r["route"] == "HUMAN":
            for n in r["raw"]["check_result"]["needs_review"]:
                rc[f"{n.get('type')}/{n.get('reason')}"] += 1
                rc_ok[f"{n.get('type')}/{n.get('reason')}|정답 {label(by[sid])}"] += 1
    L += [
        table(
            sorted(([k, v] for k, v in rc.items()), key=lambda x: -x[1]), ["type/reason", "항목 수"]
        ),
        "",
        table(
            sorted(([k.split("|")[0], k.split("|")[1], v] for k, v in rc_ok.items())),
            ["type/reason", "정답", "항목 수"],
        ),
        "",
    ]
    L += [
        "## 10. 시나리오별 결과",
        "",
        table(
            [
                [
                    s["id"],
                    label(s),
                    *[
                        (
                            res[k][s["id"]]["route"]
                            if res[k].get(s["id"], {}).get("status") == "ok"
                            else "FAILED"
                            if s["id"] in res[k]
                            else "미실행"
                        )
                        for k in SYSTEMS
                    ],
                ]
                for s in scn
            ],
            ["시나리오", "정답", *NAMES.values()],
        ),
        "",
    ]
    fails = [(k, i, why(r, k)) for k in SYSTEMS for i, r in res[k].items() if r["status"] != "ok"]
    L += [
        "## 11. 실패·타임아웃",
        "",
        *([f"- {NAMES[k]} `{i}`: {w}" for k, i, w in fails] or ["없음"]),
        "",
    ]
    out = HERE / "results" / "eval-v2-detection-report.md"
    out.write_text("\n".join(L), encoding="utf-8")
    print(out)
    return 0


def why(r, k):
    raw = r["raw"]
    if raw.get("error"):
        return "오류 " + raw["error"][:140]
    if k == "pure_llm":
        a = [x for x in raw.get("attempts", []) if "data" in x]
        return ("요약: " + a[-1]["data"]["summary"][:160]) if a else "응답 없음"
    if k == "yakgwa":
        c = raw["check_result"]
        return f"구간 {raw.get('hunks')}개, 변경 {len(c['changes'])}, 검토 {[n.get('reason') for n in c['needs_review']]}, 의미변화없음 {len(c['llm_dismissed'])}"
    if k == "rule_based":
        return f"숫자 {raw.get('numbers')}, 키워드 {raw.get('keywords')}"[:200]
    return ""


if __name__ == "__main__":
    raise SystemExit(main())
