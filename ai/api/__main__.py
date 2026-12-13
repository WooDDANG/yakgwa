"""유지보수 실행 API를 띄운다(내부망 전용).

uv run python -m api                       # 기본 127.0.0.1, 포트는 AI_PORT 또는 8000
uv run python -m api --host 0.0.0.0 --port 8000

BE와 같은 내부 토큰(`AI_INTERNAL_TOKEN`, 저장소 루트 `.env`나 환경 변수)이 없으면 띄우지 않는다.
"""

from __future__ import annotations

import argparse
import os
import sys

from api.app import create_app
from api.notify import RunNotifier
from api.runs import DEFAULT_TIMEOUT, RunManager, max_runs_from_env
from core.target import REPO
from llm.env import env_value, read_env_file

DEFAULT_PORT = 8000  # 저장소 루트 .env.example의 AI_PORT, BE의 AI_SERVICE_URL과 같다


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
        notifier = RunNotifier.from_env(env_value(REPO, "BE_INTERNAL_URL"), token)
        max_runs = max_runs_from_env(env_value(REPO, "AI_MAX_CONCURRENT_RUNS"))
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 2
    origins = env_value(REPO, "AI_CORS_ORIGINS")
    timeout = float(os.environ.get("AI_RUN_TIMEOUT") or DEFAULT_TIMEOUT)
    app = create_app(
        RunManager(timeout=timeout, notifier=notifier, max_runs=max_runs),
        token,
        [origin.strip() for origin in (origins or "").split(",") if origin.strip()],
    )
    import uvicorn

    print(f"실행 API: http://{args.host}:{port} (요청과 결과의 형식: 저장소 루트 contracts/)")
    uvicorn.run(app, host=args.host, port=port, log_level="info")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="api", description="유지보수 실행 API(내부망 전용)")
    parser.add_argument("--host", default="127.0.0.1", help="기본은 이 컴퓨터에서만 받는다")
    parser.add_argument("--port", type=int, help="기본은 AI_PORT, 없으면 8000")
    return parser


def main(argv: list[str] | None = None) -> int:
    return cmd_serve(build_parser().parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
