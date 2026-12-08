"""명령줄.

uv run python -m patcher scenarios                      # 시나리오 목록
uv run python -m patcher propose --scenario S3          # 수정안을 만들고 검증(대상은 그대로)
uv run python -m patcher propose --check-result ../reports/changes/<점검 결과>.json
uv run python -m patcher check <run_id> --ground-truth 기대.json   # 사람이 적은 기대 판정으로 검사
uv run python -m patcher evaluate --repeat 3            # 시나리오 평가(계획서 10장의 지표)
uv run python -m patcher examples                       # 계약 예시(contracts/examples) 다시 만들기
uv run python -m patcher serve                          # 실행 API(.env의 AI_INTERNAL_TOKEN)
uv run python -m patcher build-runner                   # 검증 컨테이너 이미지 만들기(한 번)
uv run python -m patcher build-repo-runner              # 실제 저장소 검증 이미지
uv run python -m patcher build-repo-runner --print-label # 이미지에 붙일 정의 해시 라벨만 출력(CI)
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from contextlib import nullcontext
from datetime import UTC, datetime
from pathlib import Path

import httpx

from checker.fetch import USER_AGENT
from checker.pipeline import now_utc
from core.runner import (
    REPO_IMAGE_LABEL,
    DockerRunner,
    build_image,
    build_repo_image,
    repo_image_digest,
)
from core.target import DEMO_TARGET, LLM_STATE, REPO, Target
from llm.client import (
    LlmSettings,
    ResponseCache,
    add_llm_args,
    build_llm_client,
)
from llm.env import env_value, read_env_file
from patcher.api import create_app
from patcher.delta import load_deltas
from patcher.evaluate import judge, markdown, summarize
from patcher.harness import MAX_ATTEMPTS, Harness
from patcher.proposal import HAS_PROPOSAL, REPORTS, STATUS_KO, check_proposal, write_outputs
from patcher.runs import DEFAULT_TIMEOUT, RunManager
from patcher.truth import load_truth, passed, truth_for

SCENARIOS = Path(__file__).with_name("scenarios")
RESULTS = Path(__file__).with_name("results")
EXAMPLES = REPO / "contracts" / "examples"
DEFAULT_PORT = 8000  # 저장소 루트 .env.example의 AI_PORT, BE의 AI_SERVICE_URL과 같다


def _stamp() -> str:
    return datetime.now(UTC).strftime("%Y%m%d-%H%M%S")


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
        source = args.check_result or args.deltas
    meta, deltas = load_deltas(source)
    if args.ground_truth:
        truth = load_truth(args.ground_truth)
    else:
        truth = truth_for(args.scenario) if args.scenario else None
    target = Target(args.target)
    goal = f"{meta.get('id', source.stem)}: {meta.get('title', '')}".strip(": ")
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, why = build_llm_client(LlmSettings.from_args(args, REPO), LLM_STATE, http)
        with client or nullcontext():
            if client is None:
                print(f"LLM 없음: {why} (코드 패치는 사람에게 보낸다)")
            harness = Harness(target, DockerRunner(), client, max_attempts=args.max_attempts)
            run_id = f"{meta.get('id', source.stem)}-{_stamp()}"
            hypothetical = bool(meta.get("hypothetical"))
            state = harness.propose(deltas, goal, run_id, truth, hypothetical=hypothetical)
    if state.run_error:  # 실행 오류: 수정안을 쓰지 않는다(환경을 고친 뒤 다시 실행한다)
        print(f"실행 오류: {state.run_error}", file=sys.stderr)
        return 2
    folder = write_outputs(state, target, args.out)
    print(f"\n상태: {STATUS_KO.get(state.status, state.status)}")
    for action in state.actions:
        print(f"  {action}")
    for escalation in state.escalations:
        print(f"  사람 확인 필요 {escalation['delta']}: {escalation['reason']}")
    changed = [row for row in state.impact if row["changed"]]
    if state.impact:
        print(f"대표 입력 {len(state.impact)}개 중 판정이 바뀌는 것 {len(changed)}개")
        for row in changed:
            print(f"  {row['label_ko']}: {row['before']} → {row['after']}")
    _print_truth(state.ground_truth)
    for note in state.notes:
        print(f"  메모: {note}")
    if state.status in HAS_PROPOSAL:
        print(f"수정안과 변경 보고서: {folder}")
    else:
        print(f"변경 보고서(수정안 없음): {folder / 'report.md'}")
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
                client, why = build_llm_client(
                    LlmSettings.from_args(args, REPO),
                    LLM_STATE,
                    http,
                    cache=ResponseCache(Path(tmp) / f"{name}-{run}"),
                )
                with client or nullcontext():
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
                        deltas,
                        f"{name}: {titles[name]}",
                        f"{name}-run{run}",
                        truth,
                        hypothetical=bool(meta.get("hypothetical")),
                    )
                write_outputs(state, target, out)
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
    print(f"결과: {RESULTS / f'evaluation-{stamp}.md'}, 실행별 변경 보고서와 수정안: {out}")
    return 0


def cmd_examples(args) -> int:
    """시나리오마다 새 응답 캐시로 한 번씩 실행해 계약 예시를 만든다.

    예시마다 변경 보고서와 검증 로그를, 수정안이 있는 실행 결과(검증 통과·검증 실패)면
    수정안(proposal.json, patch.diff)도 남긴다.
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
            client, why = build_llm_client(
                LlmSettings.from_args(args, REPO),
                LLM_STATE,
                http,
                cache=ResponseCache(Path(tmp) / f"cache-{name}"),
            )
            with client or nullcontext():
                if client is None:
                    print(
                        f"{name}: LLM 없음({why}), 코드 수정이 필요한 변경은 사람 확인 필요로 넘김"
                    )
                events: list[dict] = []

                def on_stage(stage: str, message: str, events=events) -> None:
                    events.append({"at": now_utc(), "stage": stage, "message_ko": message})

                harness = Harness(
                    target,
                    DockerRunner(),
                    client,
                    max_attempts=args.max_attempts,
                    on_stage=on_stage,
                )
                goal = f"{meta['id']}: {meta['title']}"
                created_at = now_utc()
                state = harness.propose(
                    deltas,
                    goal,
                    f"{meta['id']}-{_stamp()}",
                    truth_for(name),
                    hypothetical=bool(meta.get("hypothetical")),
                )
            if state.run_error:
                print(f"{name}: 실행 오류 — {state.run_error}", file=sys.stderr)
                unexpected.append(name)
                continue
            folder = write_outputs(state, target, Path(tmp) / "runs")
            dest = args.out / name
            if dest.exists():
                shutil.rmtree(dest)
            dest.mkdir(parents=True)
            for item in ("proposal.json", "patch.diff", "report.md"):
                if (folder / item).exists():  # 수정안은 검증 통과·검증 실패에만 있다
                    shutil.copy2(folder / item, dest / item)
            if (folder / "logs").is_dir():
                shutil.copytree(folder / "logs", dest / "logs")
            record = {
                "run_id": state.run_id,
                "status": "DONE",
                "stage": None,
                "events": events,
                "input_kind": "scenario",
                "created_at": created_at,
                "started_at": events[0]["at"] if events else None,
                "finished_at": now_utc(),
                "result": state.status,
                "approvable": state.approvable,
                "error": None,
            }
            (dest / "run.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
            )
            ok = judge(meta, state, 1)["ok"]
            if not ok:
                unexpected.append(name)
            mark = "" if ok else " (기대와 다름)"
            print(f"{name}: {STATUS_KO.get(state.status, state.status)}{mark} → {dest}")
    if unexpected:
        print(f"기대와 다른 예시: {', '.join(unexpected)}. 다시 실행해 확인한다", file=sys.stderr)
        return 1
    return 0


def env_example_value(name: str) -> str | None:
    """저장소 루트 .env.example에 적힌 예시 값.

    내부 토큰을 예시 값 그대로 쓰지 못하게 비교에만 쓴다.
    """
    value = read_env_file(REPO / ".env.example").get(name, "").strip()
    return value or None


def serve_token() -> str:
    """BE와 같은 내부 토큰(AI_INTERNAL_TOKEN, 환경 변수나 .env).

    없거나 .env.example의 예시 값 그대로면 ValueError.
    """
    token = env_value(REPO, "AI_INTERNAL_TOKEN")
    if not token:
        raise ValueError(
            "내부 토큰이 없다: 저장소 루트 .env에 AI_INTERNAL_TOKEN=<길고 무작위인 문자열>을 적는다"
            "(BE와 같은 값)"
        )
    if token == env_example_value("AI_INTERNAL_TOKEN"):
        raise ValueError(
            "내부 토큰이 .env.example의 예시 값 그대로다: BE와 함께 길고 무작위인 값으로 바꾼다"
        )
    return token


def serve_port(cli_port: int | None) -> int:
    """--port, 없으면 AI_PORT(환경 변수나 .env), 없으면 8000.

    8000은 BE의 AI_SERVICE_URL 기본값과 같다.
    """
    if cli_port is not None:
        return cli_port
    value = env_value(REPO, "AI_PORT")
    if not value:
        return DEFAULT_PORT
    if not value.isdigit() or not 0 < int(value) < 65536:
        raise ValueError(f"AI_PORT가 포트 번호가 아니다: {value!r}")
    return int(value)


def cmd_serve(args) -> int:
    """실행 API를 띄운다. BE와 같은 내부 토큰(AI_INTERNAL_TOKEN)이 없으면 띄우지 않는다."""
    try:
        token = serve_token()
        port = serve_port(args.port)
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 2
    origins = env_value(REPO, "AI_CORS_ORIGINS")
    timeout = float(os.environ.get("AI_RUN_TIMEOUT") or DEFAULT_TIMEOUT)
    app = create_app(
        RunManager(timeout=timeout),
        token,
        [origin.strip() for origin in (origins or "").split(",") if origin.strip()],
    )
    import uvicorn

    print(f"실행 API: http://{args.host}:{port} (요청과 결과의 형식: 저장소 루트 contracts/)")
    uvicorn.run(app, host=args.host, port=port, log_level="info")
    return 0


def _llm_options(command: argparse.ArgumentParser, out: Path = REPORTS) -> None:
    command.add_argument("--target", type=Path, default=DEMO_TARGET, help="판단 엔진 폴더")
    command.add_argument("--out", type=Path, default=out, help="결과를 쓸 폴더")
    command.add_argument("--max-attempts", type=int, default=MAX_ATTEMPTS)
    add_llm_args(command, no_llm_help="코드 패치 없이(데이터만)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="patcher", description="약과 규정 패치 에이전트")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("scenarios", help="시나리오 목록")
    sub.add_parser("build-runner", help="검증 컨테이너 이미지를 만든다")
    repo_runner = sub.add_parser(
        "build-repo-runner",
        help="실제 저장소 검증 이미지를 만든다(저장소 lockfile로 BE 의존성 설치)",
    )
    repo_runner.add_argument(
        "--print-label",
        action="store_true",
        help="빌드하지 않고 이미지에 붙일 정의 해시 라벨(키=값)만 출력한다(CI의 캐시 빌드용)",
    )

    propose = sub.add_parser("propose", help="수정안을 만들고 샌드박스에서 검증한다")
    source = propose.add_mutually_exclusive_group(required=True)
    source.add_argument("--scenario", help="patcher/scenarios의 시나리오 id(예: S3)")
    source.add_argument("--check-result", type=Path, help="점검 결과 JSON(변경 점검기 출력)")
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

    serve = sub.add_parser("serve", help="실행 API를 띄운다(내부망 전용)")
    serve.add_argument("--host", default="127.0.0.1", help="기본은 이 컴퓨터에서만 받는다")
    serve.add_argument("--port", type=int, help="기본은 AI_PORT, 없으면 8000")

    check = sub.add_parser("check", help="저장한 수정안을 기대 판정으로 검사한다")
    check.add_argument("run_id")
    check.add_argument("--ground-truth", type=Path, required=True, help="기대 판정 JSON")
    check.add_argument("--out", type=Path, default=REPORTS)
    check.add_argument("--target", type=Path, default=DEMO_TARGET)

    return parser


def cmd_build_repo_runner(args: argparse.Namespace) -> int:
    if args.print_label:
        print(f"{REPO_IMAGE_LABEL}={repo_image_digest()}")
        return 0
    return build_repo_image()


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    commands = {
        "scenarios": cmd_scenarios,
        "propose": cmd_propose,
        "check": cmd_check,
        "evaluate": cmd_evaluate,
        "examples": cmd_examples,
        "serve": cmd_serve,
        "build-runner": lambda _args: build_image(),
        "build-repo-runner": cmd_build_repo_runner,
    }
    try:
        return commands[args.command](args)
    except (ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
