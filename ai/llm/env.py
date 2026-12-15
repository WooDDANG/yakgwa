"""저장소 루트 `.env`와 환경 변수 읽기(점검기·패치 하네스·평가 실행기가 함께 쓴다).

값은 어디에도 출력하지 않는다. 같은 이름이 둘 다 있으면 환경 변수가 이긴다.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path


def read_env_file(path: Path | None) -> dict[str, str]:
    """`.env` 형식 파일을 읽어 키→값 사전으로 돌려준다(없으면 빈 사전)."""
    if path is None or not path.is_file():
        return {}
    values: dict[str, str] = {}
    text = path.read_bytes().decode("utf-8-sig", errors="replace")
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        key, sep, value = stripped.partition("=")
        if not sep:
            continue
        name = key.removeprefix("export ").strip()
        cleaned = value.strip().strip("'\"")
        if name:
            values[name] = cleaned
    return values


def load_env(repo_root: Path) -> dict[str, str]:
    """저장소 루트 `.env`에 환경 변수를 덮어쓴 사전."""
    merged = read_env_file(repo_root / ".env")
    merged.update(os.environ)
    return merged


def env_value(repo_root: Path, name: str) -> str | None:
    """환경 변수, 없으면 저장소 루트 `.env`에서 값 하나를 읽는다(빈 값은 None)."""
    value = load_env(repo_root).get(name, "").strip()
    return value or None


def env_int(env: Mapping[str, str], name: str, default: int) -> int:
    """환경 변수에서 정수를 읽는다. 비었으면 기본값, 정수가 아니면 ValueError."""
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name}는 정수여야 한다: {raw!r}") from exc


def env_float(env: Mapping[str, str], name: str, default: float | None = None) -> float | None:
    """환경 변수에서 실수를 읽는다. 비었으면 기본값, 숫자가 아니면 ValueError."""
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise ValueError(f"{name}는 수여야 한다: {raw!r}") from exc
