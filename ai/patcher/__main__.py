"""명령줄.

uv run python -m patcher scenarios                      # 시나리오 목록
uv run python -m patcher propose --scenario S3          # 수정안을 만들고 검증(대상은 그대로)
uv run python -m patcher propose --report ../reports/changes/<보고서>.json
uv run python -m patcher check <run_id> --ground-truth 기대.json   # 사람이 적은 기대 판정으로 검사
uv run python -m patcher approve <run_id> [--commit]   # 사람이 승인하면 대상에 반영
uv run python -m patcher reject <run_id> --reason "..."
uv run python -m patcher evaluate --repeat 3            # 시나리오 평가(계획서 10장의 지표)
uv run python -m patcher examples                       # 계약 예시(contracts/examples) 다시 만들기
uv run python -m patcher build-runner                   # 검증 컨테이너 이미지 만들기(한 번)
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import httpx

from checker.fetch import USER_AGENT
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
from patcher.delta import load_deltas
from patcher.evaluate import judge, markdown, summarize
from patcher.harness import MAX_ATTEMPTS, Harness
from patcher.proposal import REPORTS, STATUS_KO, approve, check_proposal, reject, write_proposal
from patcher.runner import DockerRunner, build_image
from patcher.target import AI, DEMO_TARGET, REPO, Target
from patcher.truth import load_truth, passed, truth_for

SCENARIOS = Path(__file__).with_name("scenarios")
RESULTS = Path(__file__).with_name("results")
LLM_STATE = AI.parent / "data" / "snapshots" / "_llm"
EXAMPLES = REPO / "contracts" / "examples"


def _stamp() -> str:
    return datetime.now(UTC).strftime("%Y%m%d-%H%M%S")


def llm_client(args, http: httpx.Client, cache: ResponseCache | None = None):
    """점검기와 같은 키·한도·모델 순서(기본: NVIDIA의 Nemotron, 안 되면 OpenRouter의 ERNIE)."""
    if args.no_llm:
        return None, "--no-llm"
    keys = load_api_keys(AI.parent)
    for api in APIS:
        if args.llm_api == api.name and api.name not in keys:
            return None, f"{api.label} 키가 없음(저장소 루트 .env의 {api.key_name})"
    models = choose_models(args.llm_api, keys)
    if not models:
        return None, "LLM 키가 없음(저장소 루트 .env)"
    budgets = {
        m.api.name: make_budget(LLM_STATE, m.api, getattr(args, f"{m.api.name}_daily_limit"))
        for m in models
    }
    cache = cache or ResponseCache(LLM_STATE / "cache")
    return LlmClient(keys, http, budgets, cache, models=models), ""


def cmd_scenarios(_args) -> int:
    for path in sorted(SCENARIOS.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        kind = "가상" if data.get("hypothetical") else "실제 자료"
        truth = " · 정답 있음" if truth_for(data["id"]) else ""
        print(f"{data['id']:4s} {data['title']} [{kind}{truth}] 기대: {', '.join(data['expect'])}")
    return 0


def _print_truth(result: dict | None) -> None:
    if result is None:
        return
    if result.get("error"):
        print(f"독립 정답 검사({result['source']}): 검사하지 못함 — {result['error'][:200]}")
        return
    ok = result["total"] - result["failed"]
    print(f"독립 정답 검사({result['source']}): {ok}/{result['total']} 맞음")
    for row in result["cases"]:
        if not row["ok"]:
            mark = " (과소판정)" if row["under"] else ""
            print(f"  틀림 {row['label_ko']}: 기대 {row['expect']}, 결과 {row['got']}{mark}")


def cmd_propose(args) -> int:
    if args.scenario:
        source = SCENARIOS / f"{args.scenario}.json"
        if not source.exists():
            print(f"시나리오가 없다: {args.scenario}", file=sys.stderr)
            return 2
    else:
        source = args.report or args.deltas
    meta, deltas = load_deltas(source)
    if args.ground_truth:
        truth = load_truth(args.ground_truth)
    else:
        truth = truth_for(args.scenario) if args.scenario else None
    target = Target(args.target)
    goal = f"{meta.get('id', source.stem)}: {meta.get('title', '')}".strip(": ")
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, why = llm_client(args, http)
        if client is None:
            print(f"LLM 없음: {why} (코드 패치는 사람에게 보낸다)")
        harness = Harness(target, DockerRunner(), client, max_attempts=args.max_attempts)
        run_id = f"{meta.get('id', source.stem)}-{_stamp()}"
        state = harness.propose(deltas, goal, run_id, truth)
    folder = write_proposal(state, target, args.out)
    print(f"\n상태: {STATUS_KO.get(state.status, state.status)}")
    for action in state.actions:
        print(f"  {action}")
    for escalation in state.escalations:
        print(f"  보류 {escalation['delta']}: {escalation['reason']}")
    changed = [row for row in state.impact if row["changed"]]
    if state.impact:
        print(f"대표 입력 {len(state.impact)}개 중 판정이 바뀌는 것 {len(changed)}개")
        for row in changed:
            print(f"  {row['label_ko']}: {row['before']} → {row['after']}")
    _print_truth(state.ground_truth)
    for note in state.notes:
        print(f"  메모: {note}")
    print(f"수정안: {folder}")
    return 0 if state.status in ("VALIDATED", "NO_CHANGE", "ESCALATED") else 1


def cmd_check(args) -> int:
    truth = load_truth(args.ground_truth)
    result = check_proposal(args.out / args.run_id, Target(args.target), truth, DockerRunner())
    _print_truth(result)
    return 0 if passed(result) else 1


def cmd_evaluate(args) -> int:
    names = args.scenarios or sorted(path.stem for path in SCENARIOS.glob("*.json"))
    target = Target(args.target)
    stamp = _stamp()
    out = args.out / f"evaluation-{stamp}"
    rows: list[dict] = []
    titles: dict[str, str] = {}
    model = "없음(--no-llm)"
    with (
        httpx.Client(headers={"User-Agent": USER_AGENT}) as http,
        tempfile.TemporaryDirectory(prefix="patcher-eval-cache-") as tmp,
    ):
        for name in names:
            meta, deltas = load_deltas(SCENARIOS / f"{name}.json")
            titles[name] = meta.get("title", "")
            truth = truth_for(name)
            for run in range(1, args.repeat + 1):
                # 반복마다 빈 캐시: 같은 프롬프트라도 모델을 다시 불러 흔들림을 잰다
                client, why = llm_client(args, http, ResponseCache(Path(tmp) / f"{name}-{run}"))
                if client is not None:
                    model = client.models[0].id
                print(f"== {name} 실행 {run}/{args.repeat}", flush=True)
                harness = Harness(
                    target,
                    DockerRunner(),
                    client,
                    max_attempts=args.max_attempts,
                    log=lambda message: print(f"  {message}", flush=True),
                )
                state = harness.propose(
                    deltas, f"{name}: {titles[name]}", f"{name}-run{run}", truth
                )
                write_proposal(state, target, out)
                row = judge(meta, state, run)
                rows.append(row)
                print(f"  → {'성공' if row['ok'] else '실패'}({state.status})", flush=True)
    summary = summarize(rows)
    RESULTS.mkdir(exist_ok=True)
    when = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    record = {"when": when, "model": model, "repeat": args.repeat, "summary": summary, "runs": rows}
    (RESULTS / f"evaluation-{stamp}.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    report = markdown(summary, rows, titles, when, model)
    (RESULTS / f"evaluation-{stamp}.md").write_text(report, encoding="utf-8")
    print("\n" + report)
    print(f"결과: {RESULTS / f'evaluation-{stamp}.md'}, 수정안: {out}")
    return 0


def cmd_approve(args) -> int:
    files = approve(args.out / args.run_id, Target(args.target), args.by, args.commit)
    print(f"반영함({len(files)}개 파일): {', '.join(files)}")
    return 0


def cmd_reject(args) -> int:
    reject(args.out / args.run_id, args.reason)
    print("반려 사유를 남겼다")
    return 0


def cmd_examples(args) -> int:
    """시나리오마다 새 응답 캐시로 한 번씩 실행해 계약 예시를 만든다.

    예시마다 수정안(proposal.json), diff, 변경 보고서, 검증 로그를 남긴다.
    """
    target = Target(args.target)
    names = args.scenarios or [path.stem for path in sorted(SCENARIOS.glob("*.json"))]
    unexpected = []
    with (
        tempfile.TemporaryDirectory(prefix="patcher-examples-") as tmp,
        httpx.Client(headers={"User-Agent": USER_AGENT}) as http,
    ):
        for name in names:
            meta, deltas = load_deltas(SCENARIOS / f"{name}.json")
            client, why = llm_client(args, http, ResponseCache(Path(tmp) / f"cache-{name}"))
            if client is None:
                print(f"{name}: LLM 없음({why}), 코드 패치가 필요한 변경은 보류된다")
            harness = Harness(target, DockerRunner(), client, max_attempts=args.max_attempts)
            goal = f"{meta['id']}: {meta['title']}"
            state = harness.propose(deltas, goal, f"{meta['id']}-{_stamp()}", truth_for(name))
            folder = write_proposal(state, target, Path(tmp) / "runs")
            dest = args.out / name
            if dest.exists():
                shutil.rmtree(dest)
            dest.mkdir(parents=True)
            for item in ("proposal.json", "patch.diff", "report.md"):
                shutil.copy2(folder / item, dest / item)
            if (folder / "logs").is_dir():
                shutil.copytree(folder / "logs", dest / "logs")
            ok = judge(meta, state, 1)["ok"]
            if not ok:
                unexpected.append(name)
            mark = "" if ok else " (기대와 다름)"
            print(f"{name}: {STATUS_KO.get(state.status, state.status)}{mark} → {dest}")
    if unexpected:
        print(f"기대와 다른 예시: {', '.join(unexpected)}. 다시 실행해 확인한다", file=sys.stderr)
        return 1
    return 0


def _llm_options(command: argparse.ArgumentParser, out: Path = REPORTS) -> None:
    command.add_argument("--target", type=Path, default=DEMO_TARGET, help="판단 엔진 폴더")
    command.add_argument("--out", type=Path, default=out, help="결과를 쓸 폴더")
    command.add_argument("--max-attempts", type=int, default=MAX_ATTEMPTS)
    command.add_argument("--no-llm", action="store_true", help="코드 패치 없이(데이터만)")
    command.add_argument(
        "--llm-api", choices=("auto", NVIDIA.name, OPENROUTER.name), default="auto"
    )
    for api in APIS:
        command.add_argument(f"--{api.name}-daily-limit", type=int, default=api.daily_limit)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="patcher", description="약과 규정 패치 에이전트")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("scenarios", help="시나리오 목록")
    sub.add_parser("build-runner", help="검증 컨테이너 이미지를 만든다")

    propose = sub.add_parser("propose", help="수정안을 만들고 샌드박스에서 검증한다")
    source = propose.add_mutually_exclusive_group(required=True)
    source.add_argument("--scenario", help="patcher/scenarios의 시나리오 id(예: S3)")
    source.add_argument("--report", type=Path, help="점검기 보고서 JSON")
    source.add_argument("--deltas", type=Path, help='변경 목록 JSON({"deltas": [...]})')
    propose.add_argument(
        "--ground-truth",
        type=Path,
        help="기대 판정 JSON(시나리오는 be/tests/evaluation/ground_truth/에서 찾는다)",
    )
    _llm_options(propose)

    evaluate = sub.add_parser("evaluate", help="시나리오를 반복 실행해 지표를 잰다")
    evaluate.add_argument("--scenarios", nargs="*", help="이 시나리오만(기본: 모두)")
    evaluate.add_argument("--repeat", type=int, default=3, help="시나리오마다 실행 횟수")
    _llm_options(evaluate)

    examples = sub.add_parser("examples", help="계약 예시(contracts/examples)를 다시 만든다")
    examples.add_argument("--scenarios", nargs="*", help="이 시나리오만(기본: 모두)")
    _llm_options(examples, EXAMPLES)

    check = sub.add_parser("check", help="저장한 수정안을 기대 판정으로 검사한다")
    check.add_argument("run_id")
    check.add_argument("--ground-truth", type=Path, required=True, help="기대 판정 JSON")
    check.add_argument("--out", type=Path, default=REPORTS)
    check.add_argument("--target", type=Path, default=DEMO_TARGET)

    for name, helptext in (
        ("approve", "수정안을 대상에 반영한다"),
        ("reject", "수정안을 반려한다"),
    ):
        command = sub.add_parser(name, help=helptext)
        command.add_argument("run_id")
        command.add_argument("--out", type=Path, default=REPORTS)
        if name == "approve":
            command.add_argument("--target", type=Path, default=DEMO_TARGET)
            command.add_argument("--by", help="승인한 사람(기록용, 선택)")
            command.add_argument("--commit", action="store_true", help="바꾼 파일을 Git에 커밋")
        else:
            command.add_argument("--reason", required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    commands = {
        "scenarios": cmd_scenarios,
        "propose": cmd_propose,
        "check": cmd_check,
        "evaluate": cmd_evaluate,
        "examples": cmd_examples,
        "approve": cmd_approve,
        "reject": cmd_reject,
        "build-runner": lambda _args: build_image(),
    }
    try:
        return commands[args.command](args)
    except (ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
