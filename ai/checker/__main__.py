"""명령줄 실행.

    uv run python -m checker run [--rules 규칙.json] [--no-llm] [--llm-api auto|nvidia|openrouter]
    uv run python -m checker replay --source <출처 id> <이전 원문> <새 원문> [--rules 규칙.json]

replay는 내려받아 둔 두 판(예: 보관본)을 출처 하나로 비교해 보고서를 출력한다(평가용).
LLM은 NVIDIA_API_KEY가 있으면 NVIDIA의 Nemotron, 없으면 OpenRouter의 Nemotron을 먼저 부르고,
답하지 못하면 OpenRouter의 ERNIE를 부른다(--llm-api로 고정할 수 있다).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import httpx

from checker.compare import compare
from checker.config import DEFAULT_SOURCES, load_sources
from checker.fetch import USER_AGENT, make_client
from checker.llm import (
    APIS,
    NVIDIA,
    OPENROUTER,
    LlmClient,
    ResponseCache,
    choose_models,
    load_api_keys,
    make_budget,
)
from checker.pipeline import analyze, now_utc, run
from checker.report import build_report, write_report
from checker.rules import RuleSet, load_rules
from checker.store import SnapshotStore
from checker.triage import triage

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RULES = REPO_ROOT / "data" / "policies"
DEFAULT_STATE = REPO_ROOT / "data" / "snapshots"


def _common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--sources", type=Path, default=DEFAULT_SOURCES)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument(
        "--rules",
        type=Path,
        help="규칙 데이터 JSON 파일이나 폴더(기본: data/policies/에 JSON이 있으면 그것)",
    )
    parser.add_argument("--no-llm", action="store_true", help="LLM 단계를 건너뛴다")
    parser.add_argument(
        "--llm-api",
        choices=("auto", NVIDIA.name, OPENROUTER.name),
        default="auto",
        help="주 모델을 부를 곳(auto: NVIDIA 키가 있으면 NVIDIA). 예비 모델은 OpenRouter의 ERNIE",
    )
    for api in APIS:
        parser.add_argument(
            f"--{api.name}-daily-limit",
            type=int,
            default=api.daily_limit,
            help=f"{api.label} 하루 요청 한도(기본 {api.daily_limit}, 실패한 요청도 센다)",
        )


def _load_rules(path: Path | None) -> RuleSet | None:
    if path is None and DEFAULT_RULES.is_dir() and any(DEFAULT_RULES.rglob("*.json")):
        path = DEFAULT_RULES
    return load_rules(path) if path else None


def _llm_client(args, http: httpx.Client) -> tuple[LlmClient | None, str]:
    if args.no_llm:
        return None, "--no-llm으로 LLM 단계를 건너뜀"
    keys = load_api_keys(REPO_ROOT)
    for api in APIS:
        if args.llm_api == api.name and api.name not in keys:
            why = f"{api.label} 키가 없어 LLM 단계를 건너뜀(저장소 루트 .env의 {api.key_name})"
            return None, why
    models = choose_models(args.llm_api, keys)
    if not models:
        names = "나 ".join(api.key_name for api in APIS)
        return None, f"LLM 키가 없어 LLM 단계를 건너뜀(저장소 루트 .env의 {names})"
    folder = args.state_dir / "_llm"
    budgets = {
        m.api.name: make_budget(folder, m.api, getattr(args, f"{m.api.name}_daily_limit"))
        for m in models
    }
    return LlmClient(keys, http, budgets, ResponseCache(folder / "cache"), models=models), ""


def _print_llm(llm, file=None) -> None:
    file = file or sys.stdout
    if llm.usage:
        u = llm.usage
        left = ", ".join(f"{name} {n}회" for name, n in u["requests_left_today"].items())
        print(
            f"LLM: 요청 {u['requests']}회(캐시 {u['cached']}회), "
            f"토큰 {u['prompt_tokens']}+{u['completion_tokens']}, 오늘 남은 요청 {left}",
            file=file,
        )
    for source_id, why in llm.skipped.items():
        print(f"LLM 건너뜀 {source_id}: {why}", file=file)


def cmd_run(args) -> int:
    sources = load_sources(args.sources)
    if args.only:
        sources = [s for s in sources if s.id in set(args.only)]
    ruleset = _load_rules(args.rules)
    with make_client() as fetch_client:
        checked_at, outcomes = run(sources, fetch_client, SnapshotStore(args.state_dir))
    by_id = {s.id: s for s in sources}
    comparison = compare(outcomes, by_id, ruleset, checked_at) if ruleset else None
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, reason = _llm_client(args, http)
        llm = triage(outcomes, comparison, ruleset, by_id, client, checked_at, reason)
    report = build_report(
        checked_at, outcomes, comparison, ruleset.release if ruleset else None, llm
    )
    path = write_report(report, args.reports_dir)

    for o in outcomes:
        extra = f" (본문 {len(o.hunks)}곳 변경)" if o.hunks else ""
        if o.row_changes:
            counts = {name: len(items) for name, items in o.row_changes.items() if items}
            extra += f" (표 행 {counts})"
        print(f"{o.status:12s} {o.source_id}{extra}")
    for alert in report["source_alerts"]:
        print(f"ALERT {alert['type']:15s} {alert['source_id']}: {alert['detail']}")
    if ruleset is None:
        print("규칙 데이터 없음: 규칙 대조를 건너뜀(--rules로 지정)")
    _print_llm(llm)
    print(
        f"규칙 변경 제안 {len(report['changes'])}건, 검토 필요 {len(report['needs_review'])}건, "
        f"LLM이 넘긴 변경 {len(report['llm_dismissed'])}건"
    )
    print(f"보고서: {path}")
    return 0


def cmd_replay(args) -> int:
    sources = {s.id: s for s in load_sources(args.sources)}
    source = sources.get(args.source)
    if source is None:
        print(f"알 수 없는 출처 id: {args.source}", file=sys.stderr)
        return 2
    if args.out:  # 모델을 부른 뒤 저장에 실패하지 않도록 먼저 폴더를 만든다
        args.out.parent.mkdir(parents=True, exist_ok=True)
    ruleset = _load_rules(args.rules)
    old = analyze(source, args.old.read_bytes(), None)
    if old.lines is None:
        print(f"이전 원문을 읽지 못함: {old.alerts}", file=sys.stderr)
        return 2
    outcome = analyze(source, args.new.read_bytes(), old.lines, "", old.rows)
    checked_at = now_utc()
    comparison = compare([outcome], sources, ruleset, checked_at) if ruleset else None
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, reason = _llm_client(args, http)
        llm = triage([outcome], comparison, ruleset, sources, client, checked_at, reason)
    report = build_report(
        checked_at, [outcome], comparison, ruleset.release if ruleset else None, llm
    )
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
        print(f"보고서: {args.out}", file=sys.stderr)
    else:
        print(text)
    _print_llm(llm, file=sys.stderr)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="checker", description="약과 규정 변경 점검기")
    sub = parser.add_subparsers(dest="command", required=True)

    run_cmd = sub.add_parser("run", help="모든 출처를 한 번 점검하고 보고서를 쓴다")
    _common(run_cmd)
    run_cmd.add_argument("--reports-dir", type=Path, default=REPO_ROOT / "reports" / "changes")
    run_cmd.add_argument("--only", nargs="*", help="이 id의 출처만 점검")

    replay_cmd = sub.add_parser("replay", help="저장해 둔 두 판을 비교해 보고서를 출력한다")
    _common(replay_cmd)
    replay_cmd.add_argument("--source", required=True, help="sources.toml의 출처 id")
    replay_cmd.add_argument("old", type=Path, help="이전 판 원문(HTML·PDF)")
    replay_cmd.add_argument("new", type=Path, help="새 판 원문(HTML·PDF)")
    replay_cmd.add_argument("--out", type=Path, help="보고서 JSON 파일(없으면 표준 출력)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return cmd_run(args) if args.command == "run" else cmd_replay(args)
    except (ValueError, OSError) as exc:  # 규칙 데이터·설정 오류, 없는 파일
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
