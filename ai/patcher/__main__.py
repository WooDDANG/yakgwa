"""명령줄.

uv run python -m patcher build-repo-runner              # 실제 저장소 검증 이미지
uv run python -m patcher build-repo-runner --print-label # 이미지에 붙일 정의 해시 라벨만 출력(CI)
"""

from __future__ import annotations

import argparse
import sys

from core.runner import REPO_IMAGE_LABEL, build_repo_image, repo_image_digest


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
    return parser


def cmd_build_repo_runner(args: argparse.Namespace) -> int:
    if args.print_label:
        print(f"{REPO_IMAGE_LABEL}={repo_image_digest()}")
        return 0
    return build_repo_image()


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return cmd_build_repo_runner(args)
    except (ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
