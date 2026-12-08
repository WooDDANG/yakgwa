"""보관본 재생 사례 목록(`replay_cases.toml`): 요청의 `input.replay_case`가 고르는 기준 판 → 새 판.

요청은 사례 ID만 고른다. 파일 경로는 이 목록에만 있어 요청으로 서버의 임의 파일을 읽게 할 수 없다.
"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from functools import cache
from pathlib import Path

AI_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CASES = Path(__file__).with_name("replay_cases.toml")


@dataclass(frozen=True)
class ReplayCase:
    id: str
    source: str  # BE 출처 ID
    before: Path  # 기준 판(첫 수집이 기준 스냅샷으로 저장한다)
    after: Path  # 새 판(기준 판과 비교한다)
    note: str = ""


def load_cases(path: Path = DEFAULT_CASES, root: Path = AI_ROOT) -> dict[str, ReplayCase]:
    """사례 ID → 사례. ID가 겹치면 ValueError."""
    cases: dict[str, ReplayCase] = {}
    for raw in tomllib.loads(path.read_text(encoding="utf-8")).get("case", []):
        case = ReplayCase(
            id=raw["id"],
            source=raw["source"],
            before=root / raw["before"],
            after=root / raw["after"],
            note=raw.get("note", ""),
        )
        if case.id in cases:
            raise ValueError(f"보관본 재생 사례 ID가 겹친다: {case.id}")
        cases[case.id] = case
    return cases


@cache
def default_cases() -> dict[str, ReplayCase]:
    return load_cases()
