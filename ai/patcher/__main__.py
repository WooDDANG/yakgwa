"""명령줄.

uv run python -m patcher build-repo-runner              # 실제 저장소 검증 이미지
uv run python -m patcher build-repo-runner --print-label # 이미지에 붙일 정의 해시 라벨만 출력(CI)
uv run python -m patcher truth-check                    # 실제 BE 대상 독립 정답의 형식·참조 검사
uv run python -m patcher truth-check --assess           # 지금 정책 원본으로도 판정(검증 이미지)
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from core.runner import (
    REPO_IMAGE_LABEL,
    RepoRunner,
    SimulationError,
    build_repo_image,
    repo_image_digest,
    repo_snapshot,
)
from core.target import REPO
from patcher.simulation import RepoSimulator
from patcher.truth import (
    BACKEND_GROUND_TRUTH,
    RESTRICTED,
    critical_under,
    fixtures_of,
    load_backend_truth,
    reference_problems,
    verdict_status,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="patcher", description="약과 규정 패치 에이전트")
    sub = parser.add_subparsers(dest="command", required=True)
    repo_runner = sub.add_parser(
        "build-repo-runner",
        help="실제 저장소 검증 이미지를 만든다(저장소 lockfile로 BE 의존성 설치)",
    )
    repo_runner.add_argument(
        "--print-label",
        action="store_true",
        help="빌드하지 않고 이미지에 붙일 정의 해시 라벨(키=값)만 출력한다(CI의 캐시 빌드용)",
    )

    truth_check = sub.add_parser(
        "truth-check", help="실제 BE 대상 독립 정답의 형식과 정책 원본 참조를 검사한다"
    )
    truth_check.add_argument(
        "--dir", type=Path, default=BACKEND_GROUND_TRUTH, help="독립 정답 폴더(*.json)"
    )
    truth_check.add_argument("--root", type=Path, default=REPO, help="정책 원본을 읽을 저장소")
    truth_check.add_argument("--commit", default="HEAD", help="정책 원본을 읽을 커밋")
    truth_check.add_argument(
        "--assess",
        action="store_true",
        help="그 커밋의 정책 원본으로 판정해 기대와 비교한다(실제 저장소 검증 이미지 필요)",
    )
    return parser


def cmd_build_repo_runner(args: argparse.Namespace) -> int:
    if args.print_label:
        print(f"{REPO_IMAGE_LABEL}={repo_image_digest()}")
        return 0
    return build_repo_image()


def cmd_truth_check(args: argparse.Namespace) -> int:
    """사람이 쓴 실제 BE 대상 독립 정답(#296)을 커밋하기 전에 검사한다.

    형식(필드와 값의 모양)과, 가리키는 나라·품목·출처가 정책 원본에 있는지 본다. --assess면 그
    커밋의 정책 원본으로 판정해 기대와 비교한다(실제 저장소 검증 이미지가 필요하다). 다른 사례는
    정답이나 정책 원본 가운데 하나가 틀렸다는 뜻이다. 판정 결과를 화면에 내므로 사람이 실행한다.
    """
    truth = load_backend_truth(args.dir)
    if truth is None:
        print(f"독립 정답 파일(*.json)이 없다: {args.dir}")
        return 1
    cases = truth["cases"]
    restricted = sum(case["expect"] in RESTRICTED for case in cases)
    unknown = sum(case["expect"] == "UNKNOWN" for case in cases)
    print(
        f"형식 통과: {truth['source']} 사례 {len(cases)}개"
        f"(제한 기대 {restricted}개, 판단 보류 기대 {unknown}개)"
    )
    try:
        snapshot = repo_snapshot(args.root, args.commit)
    except subprocess.CalledProcessError:
        print(f"정책 원본을 읽지 못했다: {args.root}에서 커밋 {args.commit}을 찾지 못했다")
        return 2
    problems = reference_problems(truth, snapshot)
    for problem in problems:
        print(f"참조 오류: {problem}")
    if problems:
        return 1
    print(f"참조 통과: 나라·품목·출처가 {args.commit}의 정책 원본에 있다")
    if not args.assess:
        return 0
    runner = RepoRunner()
    why = runner.problem()
    if why:
        print(f"판정하지 못함: {why}")
        return 2
    try:
        results = RepoSimulator(runner, snapshot).run(snapshot, fixtures_of(truth))
    except SimulationError as exc:
        print(f"판정하지 못함: {exc}")
        return 2
    differ = under = 0
    for case, result in zip(cases, results, strict=True):
        got = verdict_status(result)
        if got == case["expect"]:
            mark = "맞음"
        else:
            differ += 1
            under += critical_under(got, case["expect"])
            mark = "다름: 과소판정" if critical_under(got, case["expect"]) else "다름"
            if result.get("error"):
                mark += f" ({str(result['error'])[:120]})"
        print(
            f"{case['at']} {case['id']}: 기대 {case['expect']}, 지금 {got or '판정 못 함'} → {mark}"
        )
    print(f"맞음 {len(cases) - differ}개, 다름 {differ}개(과소판정 {under}개)")
    if differ:
        print(
            "다른 사례는 정답이나 정책 원본 가운데 하나가 틀렸다."
            " 정답이 맞다면 정책 원본을 고칠 일이다"
        )
    return 1 if differ else 0


COMMANDS = {
    "build-repo-runner": cmd_build_repo_runner,
    "truth-check": cmd_truth_check,
}


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return COMMANDS[args.command](args)
    except (ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
