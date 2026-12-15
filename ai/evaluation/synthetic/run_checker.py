"""가상 변경 사례를 점검기에만 넣어 AI의 답을 모은다. BE·AI 서버와 DB가 없어도 된다.

ai/에서 실행한다(저장소 루트 .env나 환경 변수에 NVIDIA_API_KEY).

    uv run python -m evaluation.synthetic.run_checker --out <결과 폴더> [--repeat 3] [사례 ID...]
    uv run python -m evaluation.synthetic.score_parts --out <결과 폴더>

AI 실행 API와 같은 조립(정책 원본의 규칙, capability 목록, 표준 로직 유형)으로 점검 질문을 부르고
답을 <결과 폴더>/answers.jsonl에 쓴다. 이미 있는 사례·회차는 건너뛰므로 멈췄다가 이어 돌릴 수 있다.
한 회차에 모델 요청이 21회쯤 들고(잡음 두 건은 코드가 거른다) 25분쯤 걸린다. 수정안 단계(patcher)는
거치지 않는다. 그 단계까지 보려면 run.py로 전체 앱을 돌린다.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import tomllib
from hashlib import sha256
from pathlib import Path

import httpx

from checker.capabilities import CAPABILITIES_REF, Capabilities
from checker.compare import compare
from checker.config import DEFAULT_SOURCES
from checker.pipeline import analyze
from checker.report import build_report
from checker.rules import load_rules
from checker.source_directory import SourceDirectory
from checker.triage import triage
from checker.triage_models import load_logic_types
from evaluation.synthetic.answers import CHECK_KEYS, REPO, read_lines
from llm.client import build_llm_client
from llm.settings import PROVIDERS, LlmSettings

AI = REPO / "ai"
HERE = Path(__file__).resolve().parent
POLICIES = REPO / "data" / "policies"
STATE = REPO / "data" / "snapshots" / "_llm"  # 하루 요청 수를 점검기와 함께 센다
CHECKED_AT = "2026-12-11T00:00:00Z"
USER_AGENT = "yakgwa-checker-evaluation"


def load_cases(ids: list[str] | None = None) -> list[dict]:
    cases = tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]
    unknown = set(ids or []) - {case["id"] for case in cases}
    if unknown:
        raise SystemExit(f"없는 사례: {', '.join(sorted(unknown))}")
    return [case for case in cases if not ids or case["id"] in ids]


def setup(case: dict) -> dict:
    """기준 판과 바꾼 판을 비교한 결과와 규칙. triage에 그대로 넘긴다."""
    by_id = {s.id: s for s in SourceDirectory.load(DEFAULT_SOURCES).collected()}
    source = by_id[case["source"]]
    base = (AI / case["page"]).read_bytes()
    old = analyze(source, base, None)
    edited = (HERE / "pages" / f"{case['id']}.html").read_bytes()
    outcome = analyze(source, edited, old.lines, sha256(base).hexdigest(), old.rows)
    ruleset = load_rules(POLICIES)
    file = REPO / CAPABILITIES_REF
    return {
        "source": source,
        "outcomes": [outcome],
        "comparison": compare([outcome], by_id, ruleset, CHECKED_AT),
        "ruleset": ruleset,
        "sources": by_id,
        "capabilities": Capabilities.load(file) if file.is_file() else None,
    }


def ask(case: dict, api: str, logic_types: list[dict], state: Path = STATE) -> dict:
    """사례 하나를 점검 질문에 넣는다. 돌려주는 check는 점검 결과의 채점에 쓰는 부분이다."""
    made = setup(case)
    began = time.monotonic()
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, reason = build_llm_client(LlmSettings.from_repo(REPO, api=api), state, http)
        if client is None:
            raise SystemExit(f"모델을 부를 수 없다: {reason}")
        with client:
            llm = triage(
                made["outcomes"],
                made["comparison"],
                made["ruleset"],
                made["sources"],
                client,
                CHECKED_AT,
                reason,
                capabilities=made["capabilities"],
                logic_types=logic_types,
            )
    ruleset = made["ruleset"]
    report = build_report(
        CHECKED_AT, made["outcomes"], made["comparison"], ruleset.release, llm, ruleset.loaded()
    )
    return {
        "seconds": round(time.monotonic() - began, 1),
        "check": {key: report.get(key) for key in CHECK_KEYS},
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="가상 변경 사례를 점검기에만 넣는다")
    parser.add_argument("cases", nargs="*", help="이 사례만(없으면 23건 모두)")
    parser.add_argument("--out", type=Path, required=True, help="결과 폴더")
    parser.add_argument("--repeat", type=int, default=1, help="회차 수")
    parser.add_argument("--api", choices=("auto", *PROVIDERS), default="auto")
    args = parser.parse_args(argv)
    cases = load_cases(args.cases)
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.out / "answers.jsonl"
    done = {(row["case"], row["round"]) for row in read_lines(path)}
    logic_types = load_logic_types(POLICIES)
    for round_no in range(1, args.repeat + 1):
        for case in cases:
            if (case["id"], round_no) in done:
                continue
            row = {"case": case["id"], "round": round_no, **ask(case, args.api, logic_types)}
            with path.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(row, ensure_ascii=False) + "\n")
            usage = row["check"].get("llm_usage") or {}
            print(
                f"{round_no}회차 {case['id']}: 요청 {usage.get('requests', 0)}회, "
                f"출력 {usage.get('completion_tokens', 0)}토큰, {row['seconds']}초",
                flush=True,
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
