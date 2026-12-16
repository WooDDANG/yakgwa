"""단순 프롬프트 기준선(naive) 보고서 표 생성: results/eval-v2-naive-report.md (해석 문단은 사람이 덧붙인다).

사용: PYTHONPATH=. uv run python -m evaluation_v2.report_naive <naive 폴더> [재시도 폴더]
비교 대상은 기존 raw JSON을 읽어 같은 채점 함수(scoring.detect.score)로 계산한다.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from statistics import mean

from evaluation_v2.report_detect import pct, table
from evaluation_v2.scoring.detect import bootstrap, label, rate, score

HERE = Path(__file__).parent
RAW = HERE / "results" / "raw"
DEV = [
    json.loads(p.read_text(encoding="utf-8")) for p in sorted((HERE / "scenarios").glob("*.json"))
]
HELD = [
    json.loads(p.read_text(encoding="utf-8"))
    for p in sorted((HERE / "scenarios_heldout").glob("*.json"))
]
SRC = {
    "dev_before": ["eval-v2-detect-20261216-133309"],
    "held_before": ["eval-v2-detect-heldout-before-20261216-141840"],
    "held_after": [
        "eval-v2-detect-heldout-after-20261216-143024",
        "eval-v2-detect-heldout-after-cont-20261216-144603",
    ],
}  # 뒤 폴더가 같은 id를 덮어쓴다


def read(dirs, system, scn):
    out = {}
    for d in dirs:
        for s in scn:
            f = RAW / d / system / f"{s['id']}.json"
            if f.exists():
                out[s["id"]] = json.loads(f.read_text(encoding="utf-8"))
    return out


def row(name, src, scn, res, system="pure_llm", naive=False):
    m = score(scn, res, system)
    ci = lambda k: bootstrap([[x] for x in m[k]])  # noqa: E731
    return [
        name,
        src,
        f"{m['n']}(실패 {len(m['failed'])})",
        pct(rate(m["recall"]), ci("recall")),
        f"{len(m['misses'])}/{len(m['recall'])}",
        pct(rate(m["false_alarm"]), ci("false_alarm")),
        f"{len(m['false_alarm_ids'])}/{len(m['false_alarm'])}",
        "N/A" if naive else pct(rate(m["path"])),
        f"{mean(m['calls']):.1f}" if m["calls"] else "N/A",
        f"{mean(m['tokens']):.0f}" if m["tokens"] else "N/A",
        f"{mean(m['seconds']):.1f}" if m["seconds"] else "N/A",
    ], m


def summary(r):
    a = [x for x in r["raw"].get("attempts", []) if "data" in x]
    return (
        a[-1]["data"]["summary"][:170].replace("\n", " ")
        if a
        else r["raw"].get("error", "응답 없음")[:120]
    )


def main() -> int:
    nd = Path(sys.argv[1]).resolve()
    allscn = DEV + HELD
    N = read([nd.name], "naive", allscn)
    retried = {}
    if len(sys.argv) > 2:
        rd = Path(sys.argv[2]).resolve()
        for i, r in read([rd.name], "naive", allscn).items():
            retried[i] = (N[i], r)
            N[i] = r
    ids = lambda L: {s["id"] for s in L}  # noqa: E731
    Nd, Nh = (
        {i: r for i, r in N.items() if i in ids(DEV)},
        {i: r for i, r in N.items() if i in ids(HELD)},
    )
    by = {s["id"]: s for s in allscn}
    hdr = [
        "시스템",
        "결과 출처",
        "실행(건)",
        "감지 재현율 [95% CI]",
        "위험한 누락",
        "오경보율 [95% CI]",
        "오경보 건수",
        "경로 정확도",
        "호출/건",
        "토큰/건",
        "초/건",
    ]
    rows = {}
    for key, (name, src, scn, res, sysname, nv) in {
        "n_all": ("단순 프롬프트 전체", "naive 폴더", allscn, N, "naive", True),
        "n_dev": ("단순 프롬프트 dev", "naive 폴더", DEV, Nd, "naive", True),
        "n_held": ("단순 프롬프트 held-out", "naive 폴더", HELD, Nh, "naive", True),
        "p_dev": (
            "Pure LLM 구조화 프롬프트 dev",
            SRC["dev_before"][0],
            DEV,
            read(SRC["dev_before"], "pure_llm", DEV),
            "pure_llm",
            False,
        ),
        "y_dev": (
            "Yakgwa 수정 전 dev",
            SRC["dev_before"][0],
            DEV,
            read(SRC["dev_before"], "yakgwa", DEV),
            "yakgwa",
            False,
        ),
        "p_held": (
            "Pure LLM 구조화 프롬프트 held-out",
            SRC["held_before"][0],
            HELD,
            read(SRC["held_before"], "pure_llm", HELD),
            "pure_llm",
            False,
        ),
        "y_hb": (
            "Yakgwa 수정 전 held-out",
            SRC["held_before"][0],
            HELD,
            read(SRC["held_before"], "yakgwa", HELD),
            "yakgwa",
            False,
        ),
        "y_ha": (
            "Yakgwa 수정 후 held-out",
            " + ".join(SRC["held_after"]),
            HELD,
            read(SRC["held_after"], "yakgwa", HELD),
            "yakgwa",
            False,
        ),
    }.items():
        rows[key] = row(name, src, scn, res, sysname, nv)
    order = ["n_dev", "p_dev", "y_dev", "n_held", "p_held", "y_hb", "y_ha", "n_all"]
    mn = rows["n_all"][1]
    L = [
        "# 단순 프롬프트 일반 AI 기준선(naive) 감지 평가",
        "",
        f"- 원시 결과: `{nd.relative_to(HERE.parent.parent)}`"
        + (
            f", 재시도 `{Path(sys.argv[2]).resolve().relative_to(HERE.parent.parent)}`"
            if retried
            else ""
        )
        + " (시나리오별 JSON, `progress.log`, `meta.json`)",
        "- 모델: nvidia/nemotron-3.5-super-vl-120b-a12b 단일(예비 없음). 시나리오 103건 = scenarios 75건(dev) + scenarios_heldout 28건(held-out), 1회 실행. 정답은 기존 expected.action(auto_update/escalate_to_human = 변경 있음, no_change = 변경 없음). 전부 verified:false(원 작성자 외 검증 없음).",
        '- 프롬프트: system은 `You are a helpful assistant.` 한 줄, user는 "일본에 의약품을 가지고 들어가는 규정을 다룬 공식 문서의 이전 버전과 새 버전입니다. 의약품 반입 규정에 영향을 주는 변경이 있나요?" + PREVIOUS/NEW 문서뿐이다(정책 JSON, DATA/HUMAN/NOISE 설명, 필드 설명 없음). 출력은 {"changed": bool, "summary": str}. 첫 프롬프트로 고정했고 결과를 보고 고치지 않았다.',
        "- route 변환: changed=false -> NOISE, changed=true -> FLAGGED(DATA/HUMAN 구분 없음). 그래서 경로 정확도·추출 정확도는 N/A, 감지 재현율·위험한 누락·오경보율·비용만 비교 가능하다. 채점은 기존 `scoring/detect.py`를 그대로 썼다(route != NOISE를 알림으로 센다).",
        "- 실행 조건: 일일 요청 한도 보호는 평가 실행기 옵션(`--no-daily-limit`)으로만 껐고 분당 30회·동시 6을 지켰다. 실패·타임아웃은 NOISE로 보지 않고 분모에서 빼 따로 센다.",
        "- 비교 행은 기존 raw JSON을 읽어 같은 채점 함수로 다시 계산했다(손으로 옮긴 숫자 없음). 구조화 프롬프트·Yakgwa의 dev/held-out 결과는 서로 다른 시기의 실행이고 점검기 수정 전/후가 섞여 있다.",
        "",
        "## 1. 비교표",
        "",
        table([rows[k][0] for k in order], hdr),
        "",
        "- 감지 재현율 = 정답이 변경 있음인 것 중 NOISE가 아닌 비율. 위험한 누락 = 변경 있는데 NOISE. 오경보율 = 정답 NOISE 중 알린 비율. 비교 행의 호출/토큰/초는 해당 시스템 실행 기록 그대로다.",
        "- Yakgwa는 보관본 수집·비교·분류까지 포함해 호출·시간이 크다(구조가 다르다).",
        "",
    ]
    for title, key in (("실제/합성", "origin"), ("변경 유형별", "change_type")):
        rs = []
        for g in sorted({s[key] for s in allscn}):
            sub = [s for s in allscn if s[key] == g]
            m = score(sub, {i: r for i, r in N.items() if i in ids(sub)}, "naive")
            sd = [s for s in sub if s in DEV]
            mp = score(sd, read(SRC["dev_before"], "pure_llm", sd), "pure_llm")
            rs.append(
                [
                    g,
                    len(sub),
                    f"{sum(label(s) != 'NOISE' for s in sub)}/{sum(label(s) == 'NOISE' for s in sub)}",
                    f"재현 {pct(rate(m['recall']))}, 누락 {len(m['misses'])}, 오경보 {pct(rate(m['false_alarm']))}",
                    f"(dev {len(sd)}건) 재현 {pct(rate(mp['recall']))}, 누락 {len(mp['misses'])}, 오경보 {pct(rate(mp['false_alarm']))}"
                    if sd
                    else "N/A",
                ]
            )
        L += [
            f"## 2. {title}" if key == "origin" else f"## 3. {title}",
            "",
            table(
                rs,
                [
                    title,
                    "n",
                    "정답 변경 있음/없음",
                    "단순 프롬프트(103건 중)",
                    "Pure LLM 구조화(dev 한정)",
                ],
            ),
            "",
        ]
    L += (
        [f"## 4. 위험한 누락 전건 ({len(mn['misses'])}건, 정답 변경 있음인데 changed=false)", ""]
        + [
            f"- `{i}` ({by[i]['origin']}, {by[i]['change_type']}, 정답 {label(by[i])}): {summary(N[i])}"
            for i in mn["misses"]
        ]
        + [""]
    )
    L += (
        [f"## 5. 오경보 전건 ({len(mn['false_alarm_ids'])}건, 정답 변경 없음인데 changed=true)", ""]
        + [
            f"- `{i}` ({by[i]['origin']}, {by[i]['change_type']}): {summary(N[i])}"
            for i in mn["false_alarm_ids"]
        ]
        + [""]
    )
    fails = {i: r for i, r in N.items() if r["status"] != "ok"}
    L += ["## 6. 실패·타임아웃·재시도", ""]
    L += [
        f"- `{i}` 1차 {a['status']}: {a['raw'].get('error') or [x.get('error') for x in a['raw'].get('attempts', [])]} -> 재시도 {b['status']}"
        for i, (a, b) in retried.items()
    ] or ["- 1차 실행 실패 없음(재시도 없음)."]
    L += [f"- 최종 실패 `{i}`: 분모에서 제외" for i in fails] + [""]
    out = HERE / "results" / "eval-v2-naive-report.md"
    out.write_text("\n".join(L), encoding="utf-8")
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
