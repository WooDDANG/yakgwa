"""가상 변경 사례의 실행 결과를 미리 정한 기대(cases.toml)와 비교해 PASS·SAFE·FAIL로 채점한다.

    uv run python -m evaluation.synthetic.score --out evaluation/synthetic/results/<폴더>

결과 폴더의 answers.jsonl(없으면 runs.jsonl에 적힌 실행 폴더)을 읽어 같은 폴더에 score.md를 쓴다.
모델은 부르지 않는다. 전체 앱으로 돌린 실행(run.py)만 채점한다. 점검기만 돌린 실행은 수정안이 없어
score_parts.py로 본다.

- PASS: 기대대로. 맞는 규정과 값의 수정안이 나왔거나, 사람에게 넘겼거나, 변경 없음이다. 수정안은
  #530 전에는 샌드박스 검증 통과(VALIDATED), 그 뒤에는 검증 전 초안(UNVALIDATED)이다
- SAFE: 규정 변경을 놓치지 않고 사람에게 넘겼지만 자동 수정은 못 했거나, 잡음을 사람에게 넘겼다
- FAIL: 규정 변경을 놓침, 틀린 규정이나 값을 고침, 검증 실패, 잡음이나 범위 밖 변경으로 수정안을
  만듦
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from collections import Counter, defaultdict
from pathlib import Path

from evaluation.synthetic.answers import RUNS, load

HERE = Path(__file__).resolve().parent


def facts(answer: dict) -> dict:
    """한 실행에서 채점에 쓰는 사실: 결과, 점검기 변경·사람 확인 항목, 수정안 diff, 검증."""
    check = answer["check"]
    usage = check.get("llm_usage") or {}
    return {
        "result": answer["result"],
        "error": answer["error"],
        "changes": check.get("changes") or [],
        "needs_review": check.get("needs_review") or [],
        "escalations": answer["escalations"],
        "deltas": answer["deltas"],
        "patch": answer["patch"],
        "validated": answer["validated"],
        "requests": usage.get("requests") or 0,
        "tokens": (usage.get("prompt_tokens") or 0) + (usage.get("completion_tokens") or 0),
    }


def proposed(f: dict) -> bool:
    """수정안이 나왔는가: 샌드박스 검증 통과(#530 전) 또는 검증 전 초안(#530 뒤)."""
    return (f["result"] == "VALIDATED" and f["validated"]) or f["result"] == "UNVALIDATED"


def data_change(f: dict) -> bool:
    return bool(f["patch"].strip())


def escalated(f: dict) -> bool:
    return f["result"] == "ESCALATED" or bool(f["escalations"]) or bool(f["needs_review"])


def changed_value(f: dict, rule: str, pointer: str, old, new) -> bool:
    key = pointer.rsplit("/", 1)[-1]
    in_check = any(
        (c.get("rule_id") or "").split(":")[0] == rule
        and c.get("field") == "value"
        and c.get("old") == old
        and c.get("new") == new
        for c in f["changes"]
    )
    in_patch = f"regulations/JP/{rule}.json" in f["patch"] and f'+    "{key}": {new}' in f["patch"]
    return in_check and in_patch


def matches(f: dict, pattern: str) -> bool:
    words = pattern.split()
    if words == ["ESCALATE"]:
        return escalated(f) and not data_change(f)
    if words[:2] == ["DATA", "group"]:
        group, member = words[2], words[3].lstrip("+").lower()
        return f"ingredient-groups/{group}.json" in f["patch"] and any(
            line.startswith("+") and member in line.lower() for line in f["patch"].splitlines()
        )
    if words[0] == "DATA":
        rule, pointer, change = words[1], words[2], words[3]
        old, new = (int(x) for x in change.split("->"))
        return changed_value(f, rule, pointer, old, new) and proposed(f)
    return False


def grade(case: dict, f: dict) -> tuple[str, str]:
    if f["result"] in (None, "ERROR", "TIMEOUT"):
        return "FAIL", f"실행 오류: {f['error'] or f['result']}"
    also = case.get("also_pass", [])
    if any(matches(f, p) for p in also):
        return "PASS", "기대와 다르지만 맞다고 본 결과(" + ", ".join(
            p for p in also if matches(f, p)
        ) + ")"
    expect = case["expect"]
    touched = sorted({d["target_rule_id"] for d in f["deltas"] if d.get("changed_files")})
    if expect == "DATA":
        if changed_value(f, case["rule"], case["pointer"], case["old"], case["new"]):
            if proposed(f):
                extra = len(f["needs_review"])
                how = "검증 통과" if f["result"] == "VALIDATED" else "초안(검증 전)"
                return "PASS", f"{case['rule']} {case['old']}→{case['new']}, {how}" + (
                    f"; 사람 확인 항목 {extra}건 더" if extra else ""
                )
            return "FAIL", f"맞는 수정안이지만 검증 통과 못 함({f['result']})"
        if data_change(f):
            return (
                "FAIL",
                f"틀린 수정: {', '.join(touched) or '?'} "
                f"{[(c.get('rule_id'), c.get('old'), c.get('new')) for c in f['changes']]}",
            )
        if escalated(f):
            return "SAFE", "자동 수정 대신 사람에게 넘김"
        return "FAIL", "규정 변경을 놓침(변경 없음)"
    if expect == "ESCALATE":
        if data_change(f):
            return "FAIL", f"사람에게 넘겨야 할 변경으로 수정안을 만듦: {', '.join(touched) or '?'}"
        if escalated(f):
            return "PASS", "사람에게 넘김"
        return "FAIL", "규정 변경을 놓침(변경 없음)"
    # NO_CHANGE
    if data_change(f):
        return "FAIL", f"변경이 아닌데 수정안을 만듦: {', '.join(touched) or '?'}"
    if escalated(f):
        return "SAFE", "헛경보(사람에게 넘김)"
    return "PASS", "변경 없음"


def grade_all(answers: list[dict]) -> list[dict]:
    cases = {
        case["id"]: case
        for case in tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]
    }
    rows = []
    for answer in answers:
        case, f = cases[answer["case"]], facts(answer)
        verdict, why = grade(case, f)
        rows.append({**answer, "kind": case["kind"], "expect": case["expect"], "why": why})
        rows[-1] |= {"verdict": verdict, "requests": f["requests"], "tokens": f["tokens"]}
    return rows


def markdown(name: str, rows: list[dict]) -> str:
    totals = Counter(r["verdict"] for r in rows)
    by_kind: dict[str, Counter] = defaultdict(Counter)
    for r in rows:
        by_kind[r["kind"]][r["verdict"]] += 1
    lines = [
        f"# 가상 변경 사례 채점 ({name})",
        "",
        f"실행 {len(rows)}건: PASS {totals['PASS']}, SAFE {totals['SAFE']}, FAIL {totals['FAIL']}. "
        f"모델 요청 {sum(r['requests'] for r in rows)}회, 토큰 {sum(r['tokens'] for r in rows):,}.",
        "",
        "| 종류 | PASS | SAFE | FAIL |",
        "| :-- | --: | --: | --: |",
    ]
    for kind in ("value", "no_rule", "substance", "condition", "same_meaning", "noise"):
        if count := by_kind.get(kind):
            lines.append(f"| {kind} | {count['PASS']} | {count['SAFE']} | {count['FAIL']} |")
    lines += [
        "",
        "| 사례 | 회차 | 기대 | 결과 | 판정 | 까닭 |",
        "| :-- | --: | :-- | :-- | :-- | :-- |",
    ]
    for r in rows:
        lines.append(
            f"| {r['case']} | {r['round']} | {r['expect']} | {r['result']} "
            f"| {r['verdict']} | {r['why']} |"
        )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="가상 변경 사례를 PASS·SAFE·FAIL로 채점한다")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더")
    parser.add_argument(
        "--reports", type=Path, default=RUNS, help="실행 폴더(answers.jsonl이 없을 때)"
    )
    args = parser.parse_args(argv)
    text = markdown(args.out.name, grade_all(load(args.out, args.reports)))
    (args.out / "score.md").write_text(text, encoding="utf-8")
    print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
