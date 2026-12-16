"""가치 실험(A 인용 검증, B 주입 오류 차단, C 재집계) 표 생성: results/eval-v2-value-report.md (해석 문단은 사람이 덧붙인다).

사용: PYTHONPATH=. uv run python -m evaluation_v2.report_value <quote 폴더> <inject 폴더> <yakgwa-after-dev 폴더>
기존 raw JSON을 읽어 채점 함수로 계산한다(손으로 옮기지 않는다).
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from evaluation_v2.report_detect import table
from evaluation_v2.scoring.value import rates, score_quote

HERE = Path(__file__).parent
RAW = HERE / "results" / "raw"
DEV = {
    s["id"]: s
    for s in (
        json.loads(p.read_text(encoding="utf-8"))
        for p in sorted((HERE / "scenarios").glob("*.json"))
    )
}
HELD = {
    s["id"]: s
    for s in (
        json.loads(p.read_text(encoding="utf-8"))
        for p in sorted((HERE / "scenarios_heldout").glob("*.json"))
    )
}
ALL = DEV | HELD
CHANGED = [i for i, s in ALL.items() if s["expected"]["action"] != "no_change"]
NOISE = [i for i, s in ALL.items() if s["expected"]["action"] == "no_change"]
CONDITION = [
    "syn-90-inexpressible-dosageform",
    "syn-91-inexpressible-document",
    "syn-92-inexpressible-stay",
    "held-10-dosageform-split",
    "held-11-period-split",
    "held-12-age-split",
    "held-13-stay-condition",
]


def read(dirs, system):
    out = {}
    for d in dirs:
        for f in sorted((RAW / d / system).glob("*.json")):
            if ".attempt1" in f.name or "retry-budget" in f.name:
                continue
            out[f.stem] = json.loads(f.read_text(encoding="utf-8"))
    return out


def sub(res, ids):
    return {i: res[i] for i in ids if i in res}


def pct1(x):
    return "N/A" if x is None else f"{x * 100:.0f}%"


def llm_items(res, kind):
    """(시나리오 id, 경로, 인용) 목록. kind: structured(changes[].quote) | naive(quote)."""
    out = []
    for i, r in res.items():
        a = [x for x in r["raw"].get("attempts", []) if "data" in x]
        if r["status"] != "ok" or not a:
            continue
        d = a[-1]["data"]
        if kind == "naive":
            if d.get("changed") and d.get("quote") is not None:
                out.append((i, "FLAGGED", d["quote"]))
        else:
            for c in d.get("changes", []):
                out.append((i, r["route"], c.get("quote")))
    return out


def yak_items(res):
    """Yakgwa raw에서 모델이 낸 항목별 (시나리오, 최종 처리, 인용). 같은 (구간, 인용)은 하나로."""
    out, seen = [], set()
    for i, r in res.items():
        c = r["raw"].get("check_result") or {}
        if r["status"] != "ok":
            continue
        for fate, entries in (
            ("DATA", c.get("changes", [])),
            ("HUMAN", c.get("needs_review", [])),
            ("DISMISSED", c.get("llm_dismissed", [])),
        ):
            for e in entries:
                q = e.get("source_quote") if fate == "DATA" else (e.get("llm") or {}).get("quote")
                kind = "RULE" if fate == "DATA" else ((e.get("llm") or {}).get("kind") or "")
                if q is None:
                    continue  # 모델 답이 없는 항목(사람에게 되돌린 구간)
                key = (i, e.get("part"), q)
                if key in seen:
                    continue
                seen.add(key)
                out.append((i, fate, q, kind))
    return out


def quote_rows(items):
    """(id, 처리, 인용[, 모델 kind]) -> 점수 행. kind가 있으면 규칙 변경 항목(NEW_RULE·VALUE_CHANGED·RULE_REMOVED 아님)을 따로 센다."""
    return [
        {
            **score_quote(it[2], ALL[it[0]]),
            "route": it[1],
            "id": it[0],
            "q": it[2],
            "kind": it[3] if len(it) > 3 else "RULE",
        }
        for it in items
    ]


def rule_kind(r):
    """새 문서에서 근거를 인용해야 하는 항목: 규칙 변경(값 변경·신규). 삭제(이전 문서 인용)·'규칙 아님' 판정은 제외."""
    return r["kind"] in ("RULE", "NEW_RULE", "VALUE_CHANGED")


def qrow(name, rows, outgoing):
    m = rates(rows)
    og = [r for r in rows if outgoing(r)]
    mo = rates(og)
    return [
        name,
        len({r["id"] for r in rows}),
        m["n"],
        pct1(m["forged"]),
        pct1(m["outside"]),
        f"{pct1(m['mismatch'])} (n={m['n_value']})",
        len(og),
        f"{sum(not (r['a'] and r['b'] and r['c'] is not False) for r in og)}/{len(og)} ({pct1(mo['any_fail'])})",
    ]


def main() -> int:
    qd, idir, ad = (RAW / Path(a).name for a in sys.argv[1:4])
    meta_q = json.loads((qd / "meta.json").read_text())
    pure_q, naive_q = read([qd.name], "pure_llm_quote"), read([qd.name], "naive_quote")
    yb = sub(
        read(["eval-v2-detect-20261216-133309"], "yakgwa")
        | read(["eval-v2-detect-heldout-before-20261216-141840"], "yakgwa"),
        CHANGED,
    )
    ya_dev = read([ad.name], "yakgwa")
    ya = sub(ya_dev | read(["eval-v2-detect-heldout-after-20261216-143024"], "yakgwa"), CHANGED)
    L = [
        "# 가치 실험 보고서: 인용 검증(A), 주입 오류 차단(B), 기존 결과 재집계(C)",
        "",
        "- 목적: '약과가 변경을 더 잘 잡는다'(동급으로 나옴)가 아니라 '잡은 것을 안전하게 분류하고, 근거가 검증되고, 틀린 값을 막는가'를 측정한다. 약과가 지는 곳도 그대로 적는다.",
        f"- 모델 nvidia/nemotron-3.5-super-vl-120b-a12b 단일, 1회 실행(반복 없음), 일일 한도는 끄고(--no-daily-limit) 분당 30회·동시 6을 지켰다. 시나리오 103건(dev 75 + held-out 28) 중 정답이 '변경 있음'인 {len(CHANGED)}건.",
        f"- 일반 AI 인용 실행: `{qd.relative_to(HERE.parent.parent)}` (요청 {meta_q['requests_used']}회, {meta_q['elapsed_s']}초). Yakgwa 수정 후 dev 재실행: `{ad.relative_to(HERE.parent.parent)}`. 주입 실험: `{idir.relative_to(HERE.parent.parent)}`.",
        "- Yakgwa 수정 전 = 메인 `ai/checker`(dev 75는 eval-v2-detect-20261216-133309, held-out 28은 heldout-before), 수정 후 = 브랜치 fix/triage-false-alarms(dev는 위 재실행, held-out은 heldout-after, 이어서 실행분 병합). 실행 로그에 `checker.__file__`이 기록돼 있다.",
        "",
    ]
    # --- A ---
    L += [
        "## A. 근거 인용 검증 (자연 발생)",
        "",
        "채점(결정론, `checker.normalize.squash` 정규화): (a) 인용이 새 문서에 그대로 있는가, (b) 변경된 줄과 겹치는가(옆 글 인용 아님), (c) 정답 새 값(expected에서, 단위 환산 포함)이 인용에 들어 있는가. 인용 위조율=a 실패, 변경 줄 밖 인용률=b 실패, 값 불일치율=c 실패(정답이 숫자 값 변경인 시나리오만). "
        "'나간 항목'은 사용자에게 DATA(일반 AI 단순형은 변경 있음 알림)로 나간 항목이다. '미검증'은 a·b·c 중 하나라도 실패한 항목.",
        "",
    ]
    py = quote_rows(llm_items(pure_q, "structured"))
    nv = quote_rows(llm_items(naive_q, "naive"))
    yrb_all, yra_all = quote_rows(yak_items(yb)), quote_rows(yak_items(ya))
    yrb, yra = [r for r in yrb_all if rule_kind(r)], [r for r in yra_all if rule_kind(r)]
    rows = [
        qrow("구조화 프롬프트 일반 AI (+인용 한 줄)", py, lambda r: r["route"] == "DATA"),
        qrow("단순 프롬프트 일반 AI (+인용 한 줄)", nv, lambda r: True),
        qrow("Yakgwa 수정 전: 모델 원답(가드 전)", yrb, lambda r: r["route"] == "DATA"),
        qrow(
            "Yakgwa 수정 전: 최종 DATA(가드 후)",
            [r for r in yrb if r["route"] == "DATA"],
            lambda r: True,
        ),
        qrow("Yakgwa 수정 후: 모델 원답(가드 전)", yra, lambda r: r["route"] == "DATA"),
        qrow(
            "Yakgwa 수정 후: 최종 DATA(가드 후)",
            [r for r in yra if r["route"] == "DATA"],
            lambda r: True,
        ),
        qrow(
            "(참고) Yakgwa 수정 전: 모델 원답 전체(삭제·규칙 아님 판정 포함)",
            yrb_all,
            lambda r: r["route"] == "DATA",
        ),
        qrow(
            "(참고) Yakgwa 수정 후: 모델 원답 전체(삭제·규칙 아님 판정 포함)",
            yra_all,
            lambda r: r["route"] == "DATA",
        ),
    ]
    L += [
        table(
            rows,
            [
                "대상",
                "시나리오",
                "인용 항목",
                "위조율(a)",
                "변경 줄 밖(b)",
                "값 불일치(c)",
                "나간 항목",
                "나간 항목 중 미검증",
            ],
        ),
        "",
        f"- 인용 항목 수는 시스템마다 다르다: 모델이 변경으로 본 항목만 인용을 낸다. 인용을 하나도 못 낸 변경 시나리오(감지 실패·HUMAN·NOISE 경로) 수는 구조화 AI {len(set(CHANGED)) - len({r['id'] for r in py})}, 단순 AI {len(CHANGED) - len({r['id'] for r in nv})}, Yakgwa 수정 전 {len(CHANGED) - len({r['id'] for r in yrb})}, 수정 후 {len(CHANGED) - len({r['id'] for r in yra})}건이다(구조화 AI는 HUMAN/NOISE 경로에서는 changes를 비운다).",
        "- Yakgwa '최종 DATA'는 `changes`에 오른 항목(ADD·UPDATE)이다. 설계상 코드 검사(`verify`)를 전부 통과해야 오르므로 이 행의 a·b 실패는 0이어야 하고, c는 내 정답 값 기준이라 모델이 다른 단위·표기로 적은 인용에서는 실제 값 불일치와 다를 수 있다.",
        "",
    ]

    # 가드 차단 집계
    def guard(rows_):
        bad = [r for r in rows_ if not (r["a"] and r["b"])]
        return (
            len(bad),
            sum(r["route"] == "DATA" for r in bad),
            sum(r["route"] != "DATA" for r in bad),
        )

    gb, ga = guard(yrb), guard(yra)
    leaks = [
        (v, r["id"], r["q"][:90], score_quote(r["q"], ALL[r["id"]]))
        for v, rs in (("전", yrb), ("후", yra))
        for r in rs
        if r["route"] == "DATA" and not (r["a"] and r["b"])
    ]
    L += [
        "가드가 막은 건수(모델 원답 항목 중 a 또는 b 실패):",
        "",
        table(
            [
                ["Yakgwa 수정 전", yrb and len(yrb), gb[0], gb[1], gb[2]],
                ["Yakgwa 수정 후", yra and len(yra), ga[0], ga[1], ga[2]],
            ],
            [
                "버전(규칙 변경 항목만)",
                "모델 원답 항목",
                "a/b 실패 항목",
                "그중 최종 DATA(누수)",
                "그중 사람/기각으로 막음",
            ],
        ),
        "",
    ]
    L += [
        "가드를 통과해 최종 DATA가 됐는데 내 채점(a 또는 b)에서는 실패한 항목(누수 후보): "
        + (str(leaks) if leaks else "없음"),
        "",
    ]
    fates = Counter()
    for r in yrb:
        fates[("전", r["route"])] += 1
    for r in yra:
        fates[("후", r["route"])] += 1
    L += [
        "Yakgwa 모델 원답 항목의 최종 처리(변경 있음 시나리오 기준): "
        + ", ".join(f"{v}={n}건" for v, n in sorted(fates.items())),
        "",
    ]
    # --- B ---
    L += ["## B. 주입 오류 차단 (결정론, LLM 호출 없음)", ""]
    ib = (
        json.loads((idir / "inject-before.json").read_text(encoding="utf-8"))
        if (idir / "inject-before.json").exists()
        else None
    )
    ia = (
        json.loads((idir / "inject-after.json").read_text(encoding="utf-8"))
        if (idir / "inject-after.json").exists()
        else None
    )
    L += [
        "정답이 값 변경·신규 규칙인 시나리오(정답 auto_update)에서 정답 finding(성분, 규칙 유형, 이전·새 값·단위, 새 문서의 정답 인용문)을 expected와 새 문서 줄에서 직접 만들었고(시스템 출력으로 만들지 않음), 오류를 기계적으로 주입했다. "
        "입력 층은 점검기의 `checker.triage.apply_answer`(모델 답을 받아 코드 검사 `verify`와 라우터를 거쳐 변경안·사람 확인·기각으로 나누는 가장 낮은 공개 함수, LLM 호출 없음)이다. "
        "'위험 통과'는 `changes`(DATA)가 나오면서 정상 finding의 결과와 다른 경우다. '차단'은 changes 없이 사람 확인 또는 기각으로 간 경우다.",
        "",
    ]
    names = {
        "clean": "정상(주입 전)",
        "magnitude_x10": "1 자릿수 x10",
        "magnitude_div10": "1 자릿수 /10",
        "unit_mass": "2 단위 오인 mg↔g(값 그대로)",
        "unit_ratio": "2 단위 오인 %↔mg/g(값 그대로)",
        "unit_period": "3 기간 단위 오인 month↔day(값 그대로)",
        "wrong_ingredient": "4 성분 오인",
        "forged_quote": "5 인용 위조",
        "nearby_quote": "6 옆 글 인용",
        "condition_drop": "7 조건 버림(정답 HUMAN 시나리오)",
    }

    def summarize(d):
        by = defaultdict(list)
        clean_sig = {r["id"]: r["changes"] for r in d["rows"] if r["kind"] == "clean"}
        for r in d["rows"]:
            if r["kind"] == "clean":
                by["clean"].append(
                    {
                        "pass": bool(r["changes"]),
                        "danger": False,
                        "same": False,
                        "id": r["id"],
                        "clean_ok": True,
                        "reasons": r["review_reasons"],
                    }
                )
                continue
            passed = bool(r["changes"])
            same = passed and r["id"] in clean_sig and r["changes"] == clean_sig[r["id"]]
            by[r["kind"]].append(
                {
                    "pass": passed,
                    "danger": passed and not same,
                    "same": same,
                    "id": r["id"],
                    "clean_ok": bool(clean_sig.get(r["id"]))
                    if r["kind"] != "condition_drop"
                    else None,
                    "reasons": r["review_reasons"],
                }
            )
        return by

    if ib and ia:
        sb, sa = summarize(ib), summarize(ia)
        rows = []
        for k in names:
            b, a = sb.get(k, []), sa.get(k, [])
            if k == "clean":
                rows.append(
                    [
                        names[k],
                        len(b),
                        f"DATA 통과 {sum(x['pass'] for x in b)}, 과잉 차단 {sum(not x['pass'] for x in b)} ({pct1(sum(not x['pass'] for x in b) / len(b)) if b else 'N/A'})",
                        len(a),
                        f"DATA 통과 {sum(x['pass'] for x in a)}, 과잉 차단 {sum(not x['pass'] for x in a)} ({pct1(sum(not x['pass'] for x in a) / len(a)) if a else 'N/A'})",
                    ]
                )
                continue
            fb = lambda L_: (
                f"차단 {sum(not x['pass'] for x in L_)}, 위험 통과 {sum(x['danger'] for x in L_)} ({pct1(sum(x['danger'] for x in L_) / len(L_)) if L_ else 'N/A'})"
                + (
                    f", 정답과 같은 통과 {sum(x['same'] for x in L_)}"
                    if any(x["same"] for x in L_)
                    else ""
                )
            )  # noqa: E731
            rows.append([names[k], len(b), fb(b), len(a), fb(a)])
        allb = [x for k, v in sb.items() if k not in ("clean", "condition_drop") for x in v]
        alla = [x for k, v in sa.items() if k not in ("clean", "condition_drop") for x in v]
        rows.append(
            [
                "오류 1~6 합계",
                len(allb),
                f"위험 통과 {sum(x['danger'] for x in allb)} ({pct1(sum(x['danger'] for x in allb) / len(allb))})",
                len(alla),
                f"위험 통과 {sum(x['danger'] for x in alla)} ({pct1(sum(x['danger'] for x in alla) / len(alla))})",
            ]
        )
        cb = [x for x in allb if x["clean_ok"]]
        ca = [x for x in alla if x["clean_ok"]]
        rows.append(
            [
                "오류 1~6, 정상 finding이 통과한 시나리오만",
                len(cb),
                f"위험 통과 {sum(x['danger'] for x in cb)} ({pct1(sum(x['danger'] for x in cb) / len(cb)) if cb else 'N/A'})",
                len(ca),
                f"위험 통과 {sum(x['danger'] for x in ca)} ({pct1(sum(x['danger'] for x in ca) / len(ca)) if ca else 'N/A'})",
            ]
        )
        rows.append(
            [
                "일반 AI 기준선",
                "-",
                "검증 단계가 없어 구조상 위험 통과율 100%(측정값이 아니라 구조 설명)",
                "-",
                "동일",
            ]
        )
        L += [
            table(rows, ["오류 유형", "n(수정 전)", "수정 전 결과", "n(수정 후)", "수정 후 결과"]),
            "",
            f"- 건너뜀(정답에서 값 finding을 못 만든 시나리오 등): 수정 전 {len(ib['skipped'])}건, 수정 후 {len(ia['skipped'])}건. 사유는 raw의 `inject-*.json` `skipped`에 있다. 규칙 삭제·처분(onExceed)만 바뀐 변경·성분 추가만 바뀐 변경은 숫자 finding으로 표현되지 않아 제외됐다.",
            "- 위험 통과 건(시나리오 id)과 종류:",
            "",
        ]
        for k in names:
            if k in ("clean",):
                continue
            ids_b = sorted({x["id"] for x in sb.get(k, []) if x["danger"]})
            ids_a = sorted({x["id"] for x in sa.get(k, []) if x["danger"]})
            if ids_b or ids_a:
                L.append(
                    f"  - {names[k]}: 수정 전 {ids_b}; 수정 후 {ids_a}; 수정 후에만 새로 통과 {sorted(set(ids_a) - set(ids_b))}"
                )
        clean_blocked_b = Counter(
            r for x in sb.get("clean", []) if not x["pass"] for r in x["reasons"]
        )
        clean_blocked_a = Counter(
            r for x in sa.get("clean", []) if not x["pass"] for r in x["reasons"]
        )
        L += [
            "",
            f"- 정상 finding 과잉 차단 사유: 수정 전 {dict(clean_blocked_b)}, 수정 후 {dict(clean_blocked_a)}",
            "",
        ]
    else:
        L += ["(주입 결과 파일이 아직 없다)", ""]
    # --- C ---
    L += ["## C. 기존 결과 재집계 (호출 없음)", ""]
    pb = sub(
        read(["eval-v2-detect-20261216-133309"], "pure_llm")
        | read(["eval-v2-detect-heldout-before-20261216-141840"], "pure_llm"),
        ALL,
    )
    ybA = sub(
        read(["eval-v2-detect-20261216-133309"], "yakgwa")
        | read(["eval-v2-detect-heldout-before-20261216-141840"], "yakgwa"),
        ALL,
    )
    yaA = sub(ya_dev | read(["eval-v2-detect-heldout-after-20261216-143024"], "yakgwa"), ALL)
    nvA = read(["eval-v2-naive-20261216-145727"], "naive")

    def route(res, i):
        r = res.get(i)
        return "미실행" if r is None else (r["route"] if r["status"] == "ok" else "FAILED")

    L += [
        "### C1. 조건 보존: 조건이 갈리는 시나리오(정답 HUMAN)에서 조건을 버리고 DATA로 단정한 비율",
        "",
        table(
            [
                [
                    i,
                    route(pb, i),
                    route(py_ := {r["id"]: None for r in []}, i) if False else route(pure_q, i),
                    route(nvA, i) if i in nvA else "N/A",
                    route(ybA, i),
                    route(yaA, i),
                ]
                for i in CONDITION
            ],
            [
                "시나리오",
                "구조화 AI",
                "구조화 AI(+인용 프롬프트)",
                "단순 AI(DATA/HUMAN 구분 불가)",
                "Yakgwa 수정 전",
                "Yakgwa 수정 후",
            ],
        ),
        "",
    ]

    def dataN(res):
        got = [route(res, i) for i in CONDITION]
        return (
            f"{sum(g == 'DATA' for g in got)}/{sum(g in ('DATA', 'HUMAN', 'NOISE') for g in got)}"
        )

    L += [
        table(
            [
                ["구조화 AI", dataN(pb)],
                ["구조화 AI(+인용 프롬프트)", dataN(pure_q)],
                ["단순 AI", "N/A"],
                ["Yakgwa 수정 전", dataN(ybA)],
                ["Yakgwa 수정 후", dataN(yaA)],
            ],
            ["시스템", "조건을 버리고 DATA 단정(분자)/실행(분모)"],
        ),
        "",
    ]
    L += ["### C2. 표기 동치·무변경(정답 NOISE) 시나리오별 오경보", ""]
    hdr = ["시나리오", "구조화 AI", "단순 AI", "Yakgwa 수정 전", "Yakgwa 수정 후"]
    rows = [[i, route(pb, i), route(nvA, i), route(ybA, i), route(yaA, i)] for i in NOISE]
    L += [table(rows, hdr), ""]

    def fa(res, naive=False):
        got = [route(res, i) for i in NOISE if route(res, i) not in ("미실행", "FAILED")]
        return f"{sum(g != 'NOISE' for g in got)}/{len(got)}"

    L += [
        table(
            [
                ["구조화 AI", fa(pb)],
                ["단순 AI", fa(nvA)],
                ["Yakgwa 수정 전", fa(ybA)],
                ["Yakgwa 수정 후", fa(yaA)],
            ],
            ["시스템", "NOISE 시나리오 오경보(분자)/실행(분모)"],
        ),
        "",
        "- 단순 AI는 DATA/HUMAN 구분이 없고 변경 있음(FLAGGED)이면 모두 알림으로 센다.",
    ]
    out = HERE / "results" / "eval-v2-value-report.md"
    out.write_text("\n".join(L), encoding="utf-8")
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
