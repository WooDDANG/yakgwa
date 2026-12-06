#!/bin/sh
# 커밋 전 검사: 스테이징된 ai/ 파이썬 파일에 ruff 린트(자동 수정)와 포맷을 돌린다.
# --frozen: 커밋 중에 ai/uv.lock을 고치거나 의존성을 새로 풀지 않는다.
if ! command -v uv >/dev/null 2>&1; then
  echo "[ai-ruff] uv가 PATH에 없어 ai/ 파이썬 파일을 검사하지 못했다." >&2
  echo "[ai-ruff] uv를 설치한 뒤(https://docs.astral.sh/uv/) 다시 커밋한다." >&2
  exit 1
fi
uv run --project ai --frozen ruff check --fix "$@" && uv run --project ai --frozen ruff format "$@"
