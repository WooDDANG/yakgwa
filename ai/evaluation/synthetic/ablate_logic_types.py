"""같은 변경을 표준 로직 유형 질문을 넣고(with) 빼고(without) 짝지어 묻는다.

표준 로직 유형 질문(#532)이 답을 얼마나 길게 만드는지, 변경을 읽는 정확도는 어떤지 비교한다.
ai/에서 실행한다.

    uv run python -m evaluation.synthetic.ablate_logic_types --out <폴더> [사례 ID...]
    uv run python -m evaluation.synthetic.ablate_logic_types --summary <pairs.jsonl>   # 요청 0회

답은 <폴더>/pairs.jsonl에 쓴다. 23건을 모두 물으면 요청 42회, 50분쯤 걸린다(잡음 두 건은 모델에 안
간다).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from statistics import median

from checker.triage_models import load_logic_types
from evaluation.synthetic.answers import read_lines
from evaluation.synthetic.run_checker import POLICIES, ask, load_cases
from evaluation.synthetic.score_parts import load_expectations, score
from llm.settings import PROVIDERS

ARMS = ("with", "without")


def tokens(row: dict) -> int:
    usage = row["check"].get("llm_usage") or {}
    return usage.get("completion_tokens") or row.get("completion_tokens") or 0


def summary(rows: list[dict]) -> str:
    """두 조건을 모두 물은 사례만 비교한다."""
    expect = load_expectations()
    pairs: dict[str, dict[str, dict]] = {}
    for row in rows:
        if tokens(row):
            pairs.setdefault(row["case"], {})[row["arm"]] = row
    pairs = {case: pair for case, pair in pairs.items() if len(pair) == len(ARMS)}
    if not pairs:
        return "두 조건을 모두 물은 사례가 없다"
    lines = ["| | 로직 유형 질문을 넣음 | 뺌 |", "| :-- | --: | --: |"]
    by_arm = {arm: [pair[arm] for pair in pairs.values()] for arm in ARMS}
    sizes = {arm: [tokens(row) for row in by_arm[arm]] for arm in ARMS}
    read = {
        arm: sum(score(expect[row["case"]], row["check"], {})["read"] for row in by_arm[arm])
        for arm in ARMS
    }
    for name, pick in (
        ("답 길이(중앙값, 토큰)", lambda arm: f"{median(sizes[arm]):,.0f}"),
        ("가장 긴 답(토큰)", lambda arm: f"{max(sizes[arm]):,}"),
        ("변경을 맞게 읽음", lambda arm: f"{read[arm]}/{len(pairs)}"),
    ):
        lines.append(f"| {name} | {pick('with')} | {pick('without')} |")
    longer = sum(a > b for a, b in zip(sizes["with"], sizes["without"], strict=True))
    ratio = sum(sizes["with"]) / sum(sizes["without"])
    lines += ["", f"{len(pairs)}쌍 중 {longer}쌍에서 질문을 넣은 답이 길다. 전체 {ratio:.1f}배."]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="로직 유형 질문을 넣고 뺀 답을 비교한다")
    parser.add_argument("cases", nargs="*", help="이 사례만(없으면 23건 모두)")
    parser.add_argument("--out", type=Path, help="답을 쓸 폴더")
    parser.add_argument("--summary", type=Path, help="저장된 pairs.jsonl만 정리한다")
    parser.add_argument("--api", choices=("auto", *PROVIDERS), default="auto")
    args = parser.parse_args(argv)
    if args.summary:
        print(summary(read_lines(args.summary)))
        return 0
    if args.out is None:
        parser.error("--out이나 --summary를 준다")
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out / "pairs.jsonl"
    logic_types = load_logic_types(POLICIES)
    for n, case in enumerate(load_cases(args.cases)):
        # 먼저 묻는 조건을 사례마다 번갈아 둔다
        for arm in ARMS if n % 2 == 0 else reversed(ARMS):
            made = ask(case, args.api, logic_types if arm == "with" else [])
            row = {"case": case["id"], "arm": arm, **made}
            with path.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(f"{case['id']} {arm}: 출력 {tokens(row)}토큰, {row['seconds']}초", flush=True)
    print(summary(read_lines(path)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
