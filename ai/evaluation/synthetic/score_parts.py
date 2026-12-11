"""실행한 답을 두 부분으로 나눠 채점한다. 모델은 부르지 않는다.

    uv run python -m evaluation.synthetic.score_parts --out evaluation/synthetic/results/<폴더>

(A) 변경 읽기: 점검기가 바뀐 줄을 찾았는가(코드), AI가 무엇이 어떻게 바뀌었는지 맞게 읽었는가(모델)
(B) 로직 가리키기: AI가 맞는 표준 로직 유형을 골랐는가, 하네스가 고칠 규정을 맞게 가리켰는가

기대값은 parts.toml이다(실행 답을 열어 보기 전에 정했다). 결과는 같은 폴더의 parts.md다. 표준 로직
유형을 묻지 않던 예전 실행(#532 전)은 (B)의 로직 유형이 모두 빗나간다.
"""

from __future__ import annotations

import argparse
import re
import sys
import tomllib
import unicodedata
from collections import defaultdict
from pathlib import Path

from evaluation.synthetic.answers import RUNS, load

HERE = Path(__file__).resolve().parent
RULE_KINDS = {"NEW_RULE", "VALUE_CHANGED", "RULE_REMOVED"}
DISMISS_KINDS = {"WORDING_ONLY", "NOT_A_RULE"}
KIND_OF = {"UPDATE": "VALUE_CHANGED", "ADD": "NEW_RULE", "REMOVE": "RULE_REMOVED"}
MEASURES = (
    ("found", "바뀐 줄 찾음"),
    ("read", "변경을 맞게 읽음"),
    ("logic", "로직 유형"),
    ("rule", "규정(없으면 없음)"),
)
DAYS = {
    "か月": 30, "ヶ月": 30, "ケ月": 30, "カ月": 30, "개월": 30, "months": 30, "month": 30, "달": 30,
    "週間": 7, "weeks": 7, "week": 7, "주": 7, "years": 365, "year": 365, "년": 365, "年": 365,
    "days": 1, "day": 1, "日": 1, "일": 1, "月": 30,
}  # fmt: skip


def load_expectations() -> dict[str, dict]:
    return tomllib.loads((HERE / "parts.toml").read_text(encoding="utf-8"))


def squash(text: object) -> str:
    """전각·띄어쓰기·대소문자·개월 표기 차이를 없앤 글(글 찾기용)."""
    plain = re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(text or ""))).lower()
    return re.sub("[ヶケカヵ]月", "か月", plain)


def in_days(value: object, unit: object) -> float | None:
    """("2", "months")나 60을 일수로. 단위가 기간이 아니면 수 그대로."""
    text = unicodedata.normalize("NFKC", str(value if value is not None else "")).lower()
    found = re.search(r"\d+(?:\.\d+)?", text)
    if not found:
        return None
    number = float(found.group())
    rest = text.replace(found.group(), " ", 1) + " " + str(unit or "").lower()
    for key, days in sorted(DAYS.items(), key=lambda item: -len(item[0])):
        if key in rest:
            return number * days
    return number


def mapped_answers(check: dict, plans: dict[str, dict]) -> list[dict]:
    """규칙에 붙은 답(changes). 새 규칙(ADD)의 대상은 로직 계획이 가리키는 규정으로 본다."""
    out = []
    for index, item in enumerate(check.get("changes") or []):
        rule = item.get("rule") or {}
        rule_id = str(item.get("rule_id") or rule.get("rule_id") or "")
        plan = plans.get(f"check_result/changes/{index}") or {}
        target = rule_id.partition(":")[0]
        if item.get("op") == "ADD":
            target = "+".join(plan.get("regulation_ids") or []) or f"new:{rule_id}"
        said = (item.get("llm_summary_ko"), rule.get("ingredient_inn"), rule_id)
        out.append({
            "kind": KIND_OF.get(item.get("op"), item.get("op")),
            "old": in_days(item.get("old"), "days"), "new": in_days(item.get("new"), "days"),
            "said": " ".join(str(part or "") for part in said),
            "seen": [item.get("source_quote")], "gone": [],
            "logic": (item.get("ai_logic_type") or {}).get("id"), "rule": target, "to": "rule",
            "note": item.get("note"),
        })  # fmt: skip
    return out


def other_answers(check: dict) -> list[dict]:
    """사람에게 간 답(needs_review)과 넘긴 답(llm_dismissed)."""
    out = []
    for section, to in (("needs_review", "person"), ("llm_dismissed", "dismissed")):
        for item in check.get(section) or []:
            llm = item.get("llm") or {}
            parts = [item.get("change") or {}, *(item.get("hunks") or [])]
            old_unit = llm.get("old_unit") or llm.get("unit")
            new_unit = llm.get("new_unit") or llm.get("unit")
            said = (llm.get("applies_to"), llm.get("ingredient"), llm.get("summary_ko"))
            out.append({
                "kind": llm.get("kind"),
                "old": in_days(llm.get("old_value"), old_unit),
                "new": in_days(llm.get("new_value"), new_unit),
                "said": " ".join(str(part or "") for part in said),
                "seen": [llm.get("quote"), *(x for p in parts for x in p.get("added") or [])],
                "gone": [x for p in parts for x in p.get("removed") or []],
                "logic": (item.get("ai_logic_type") or {}).get("id"), "rule": "", "to": to,
                "note": item.get("note") or item.get("llm_status") or item.get("reason"),
            })  # fmt: skip
    return out


def reads_right(expect: dict, answer: dict) -> bool:
    """답 하나가 기대한 변경인가: 종류, 이전·새 값(일수), 대상."""
    same = expect.get("same_value")
    if same and answer["kind"] == "VALUE_CHANGED":
        return answer["old"] == answer["new"] == same
    if answer["kind"] not in expect["kinds"]:
        return False
    if answer["kind"] not in RULE_KINDS:
        return True
    values = all(answer[key] == float(expect[key]) for key in ("old", "new") if key in expect)
    subject = expect["subject"]
    return values and (
        not subject or any(squash(name) in squash(answer["said"]) for name in subject)
    )


def rule_state(expect: dict, answers: list[dict]) -> str:
    """하네스가 가리킨 규정. right·wrong·draft(새 규칙 초안)·person(사람에게)·none(고칠 것 없음)."""
    handed = "person" if any(a["to"] == "person" for a in answers) else "none"
    edited = {a["rule"] for a in answers if a["to"] == "rule" and a["rule"]}
    wanted = set(expect["rules"])
    if wanted:
        return "right" if edited == wanted else "wrong" if edited - wanted else handed
    # 새 조건에는 새 규칙 초안이 맞다. 있던 규정을 고친 것이 아니다(2026-12-11에 답을 본 뒤 고쳤다)
    drafts = {r for r in edited if r.startswith("new:") and "NEW_RULE" in expect["kinds"]}
    if edited - set(expect.get("rules_ok", [])) - drafts:
        return "wrong"
    return "draft" if drafts else "right" if edited else handed


def score(expect: dict, check: dict, plans: dict[str, dict]) -> dict:
    answers = mapped_answers(check, plans) + other_answers(check)
    said = [a for a in answers if a["kind"]]
    filtered = not answers and bool(check.get("noise_ignored"))  # 코드가 잡음으로 거른 줄
    seen, gone = (
        "".join(squash(text) for a in answers for text in a[key]) for key in ("seen", "gone")
    )
    found = filtered or (
        all(squash(text) in seen for text in expect.get("find", []))
        and all(squash(text) in gone for text in expect.get("gone", []))
    )
    noise = not (set(expect["kinds"]) & RULE_KINDS) and "same_value" not in expect
    if noise:
        read = filtered or bool(said) and not any(a["kind"] in RULE_KINDS for a in said)
        right = next((a for a in said if a["kind"] in DISMISS_KINDS), None)
    else:
        right = next((a for a in said if reads_right(expect, a)), None)
        read = right is not None
    pick = right or next(iter(said), None)
    chosen = pick["logic"] if pick else None
    if expect["logic"]:
        logic = chosen in expect["logic"] or (
            chosen is None and "NONE" in expect["logic"] and pick is not None
        )
    else:  # 고칠 로직이 없다. 넘긴 답(dismissed)이 고른 유형은 보지 않는다
        flagged = [a for a in said if a["kind"] in RULE_KINDS and a["to"] != "dismissed"]
        logic = filtered or bool(said) and not any(a["logic"] for a in flagged)
    state = rule_state(expect, answers)
    return {
        "found": found,
        "read": read,
        "logic": logic,
        "rule": state != "wrong" and (not expect["rules"] or state == "right"),
        "rule_state": state,
        "chosen": chosen,
        "edited": sorted({a["rule"] for a in answers if a["to"] == "rule" and a["rule"]}),
        "no_answer": next((str(a["note"]) for a in answers if not a["kind"]), None),
    }


def score_all(answers: list[dict]) -> dict[str, dict[int, dict]]:
    expect = load_expectations()
    table: dict[str, dict[int, dict]] = defaultdict(dict)
    for answer in answers:
        plans = {plan["item"]: plan for plan in answer.get("plans") or []}
        table[answer["case"]][answer["round"]] = score(
            expect[answer["case"]], answer["check"], plans
        )
    return {case: table[case] for case in expect if case in table}


def totals(table: dict[str, dict[int, dict]]) -> dict[str, tuple[int, int]]:
    marks = [mark for rounds in table.values() for mark in rounds.values()]
    return {key: (sum(mark[key] for mark in marks), len(marks)) for key, _ in MEASURES}


def markdown(name: str, table: dict[str, dict[int, dict]]) -> str:
    total = totals(table)
    states = {
        "right": "맞음",
        "wrong": "틀림",
        "draft": "새 규칙 초안",
        "person": "사람에게",
        "none": "고칠 것 없음",
    }
    lines = [
        f"# 두 부분 채점 ({name})",
        "",
        "| 물음 | 맞음 |",
        "| :-- | --: |",
        *(f"| {title} | {total[key][0]}/{total[key][1]} |" for key, title in MEASURES),
        "",
        "| 사례 | " + " | ".join(title for _, title in MEASURES) + " | 고른 유형 | 가리킨 곳 |",
        "| :-- |" + " --: |" * len(MEASURES) + " :-- | :-- |",
    ]
    for case, rounds in table.items():
        marks = [rounds[key] for key in sorted(rounds)]
        cells = [f"{sum(m[key] for m in marks)}/{len(marks)}" for key, _ in MEASURES]
        types = dict.fromkeys((m["chosen"] or "없음").partition("_")[0] for m in marks)
        places = dict.fromkeys(
            states[m["rule_state"]] + (f" ({', '.join(m['edited'])})" if m["edited"] else "")
            for m in marks
        )
        lines.append(f"| {case} | {' | '.join(cells)} | {', '.join(types)} | {'; '.join(places)} |")
    cut = [
        f"- {case} {number}회차: {mark['no_answer'][:200]}"
        for case, rounds in table.items()
        for number, mark in sorted(rounds.items())
        if mark["no_answer"]
    ]
    if cut:
        lines += ["", "답을 얻지 못한 실행:", "", *cut]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="변경 읽기와 로직 가리키기를 나눠 채점한다")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더")
    parser.add_argument(
        "--reports", type=Path, default=RUNS, help="실행 폴더(answers.jsonl이 없을 때)"
    )
    args = parser.parse_args(argv)
    text = markdown(args.out.name, score_all(load(args.out, args.reports)))
    (args.out / "parts.md").write_text(text, encoding="utf-8")
    print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
