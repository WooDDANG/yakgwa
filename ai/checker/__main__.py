"""명령줄 실행.

    uv run python -m checker run [--rules 규칙.json] [--no-llm] [--llm-api auto|nvidia|openrouter]
    uv run python -m checker replay --source <출처 id> <이전 원문> <새 원문> [--rules 규칙.json]

replay는 내려받아 둔 두 판(예: 보관본)을 출처 하나로 비교해 보고서를 출력한다(평가용).
LLM은 NVIDIA_API_KEY가 있으면 NVIDIA의 Nemotron, 없으면 OpenRouter의 Nemotron을 먼저 부르고,
답하지 못하면 OpenRouter의 Muse Ember를 부른다(--llm-api로 고정할 수 있다).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from contextlib import nullcontext
from pathlib import Path

import httpx

from checker.compare import compare
from checker.config import DEFAULT_SOURCES, load_sources
from checker.fetch import USER_AGENT, make_client
from checker.pipeline import analyze, now_utc, run
from checker.report import build_report, write_report
from checker.rules import RuleSet, load_rules
from checker.sampling import mark_dismissed_samples, sample_size_from
from checker.source_directory import SourceDirectory
from checker.store import SnapshotStore
from checker.triage import triage
from checker.triage_models import load_logic_types
from llm.client import (
    LlmClient,
    LlmSettings,
    add_llm_args,
    build_llm_client,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RULES = REPO_ROOT / "data" / "policies"
DEFAULT_STATE = REPO_ROOT / "data" / "snapshots"


def _common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--sources", type=Path, default=DEFAULT_SOURCES)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument(
        "--rules",
        type=Path,
        help="규칙 데이터 JSON 파일이나 폴더(기본: data/policies/의 실제 정책 원본, "
        "데모 형식은 ai/demo-target/data/policies)",
    )
    add_llm_args(parser)


def _load_rules(path: Path | None) -> RuleSet | None:
    if path is None and DEFAULT_RULES.is_dir() and any(DEFAULT_RULES.rglob("*.json")):
        path = DEFAULT_RULES
    return load_rules(path) if path else None


def _report(
    checked_at, outcomes, comparison, ruleset: RuleSet | None, llm, sample_size: int
) -> dict:
    report = build_report(
        checked_at,
        outcomes,
        comparison,
        ruleset.release if ruleset else None,
        llm,
        ruleset.loaded() if ruleset else None,
    )
    # 점검기를 직접 돌릴 때는 실행 ID가 없어 점검 결과 ID(점검 시각)를 시드로 쓴다
    return mark_dismissed_samples(report, report["report_id"], sample_size)


def _print_rules(ruleset: RuleSet | None, file=None) -> None:
    if ruleset is None:
        return
    loaded = ruleset.loaded()
    regulations = "" if loaded["regulations"] is None else f"규정 {loaded['regulations']}개, "
    print(f"규칙 데이터({loaded['format']}): {regulations}규칙 행 {loaded['rules']}개", file=file)


def _llm_client(args, http: httpx.Client) -> tuple[LlmClient | None, str]:
    return build_llm_client(LlmSettings.from_args(args, REPO_ROOT), args.state_dir / "_llm", http)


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


def _sample_size() -> int | None:
    """표본 크기 설정. 틀렸으면 수집과 모델 호출 전에 알리고 None을 돌려준다."""
    try:
        return sample_size_from(os.environ)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return None


def cmd_run(args) -> int:
    sample_size = _sample_size()
    if sample_size is None:
        return 2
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
        with client or nullcontext():
            types = load_logic_types(args.rules)
            llm = triage(
                outcomes,
                comparison,
                ruleset,
                by_id,
                client,
                checked_at,
                reason,
                logic_types=types,
            )
    report = _report(checked_at, outcomes, comparison, ruleset, llm, sample_size)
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
    _print_rules(ruleset)
    _print_llm(llm)
    print(
        f"규칙 변경 제안 {len(report['changes'])}건, 검토 필요 {len(report['needs_review'])}건, "
        f"LLM이 넘긴 변경 {len(report['llm_dismissed'])}건"
    )
    print(f"보고서: {path}")
    return 0


def cmd_replay(args) -> int:
    sample_size = _sample_size()
    if sample_size is None:
        return 2
    directory = SourceDirectory.load(args.sources)
    sources = {s.id: s for s in directory.collected()}
    entry = directory.resolve(args.source)
    source = entry.collection if entry else None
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
        with client or nullcontext():
            types = load_logic_types(args.rules)
            llm = triage(
                [outcome],
                comparison,
                ruleset,
                sources,
                client,
                checked_at,
                reason,
                logic_types=types,
            )
    report = _report(checked_at, [outcome], comparison, ruleset, llm, sample_size)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
        print(f"보고서: {args.out}", file=sys.stderr)
    else:
        print(text)
    _print_rules(ruleset, file=sys.stderr)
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
    replay_cmd.add_argument("--source", required=True, help="sources.toml의 출처 id(BE 출처 ID)")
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
