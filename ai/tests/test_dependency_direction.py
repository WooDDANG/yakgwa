"""패키지 사이의 의존 방향을 지키는지 본다(#357).

의존은 한쪽으로만 흐른다: api → patcher → researcher → core → checker → llm.
아래 층이 위 층을 import하면(함수 안, TYPE_CHECKING 안 포함) 순환 의존이 다시 생긴다.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

AI = Path(__file__).resolve().parents[1]

# 패키지마다 import해도 되는 우리 패키지(자기 자신은 늘 된다)
ALLOWED = {
    "llm": set(),
    "checker": {"llm"},
    "core": {"checker", "llm"},
    "researcher": {"core", "checker", "llm"},
    "patcher": {"researcher", "core", "checker", "llm"},
    "api": {"patcher", "researcher", "core", "checker", "llm"},
    "evaluation": {"checker", "llm"},
    # 평가 v2의 파일럿은 patcher까지 실행해 본다(아무도 평가를 import하지 않는다).
    "evaluation_v2": {"patcher", "researcher", "core", "checker", "llm"},
}
OURS = set(ALLOWED)


def imported_packages(path: Path) -> set[str]:
    found: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            # 상대 import(`from ..patcher import x`)는 패키지 경계를 숨기므로 쓰지 않는다
            assert node.level == 0, f"{path.relative_to(AI)}: 상대 import는 쓰지 않는다"
            if node.module:
                found.add(node.module.split(".")[0])
    return found & OURS


@pytest.mark.parametrize("package", sorted(ALLOWED))
def test_package_imports_only_lower_layers(package: str) -> None:
    allowed = ALLOWED[package] | {package}
    violations = [
        f"{path.relative_to(AI)}: {sorted(imported_packages(path) - allowed)}"
        for path in sorted((AI / package).rglob("*.py"))
        if imported_packages(path) - allowed
    ]
    assert not violations, "아래 층이 위 층을 import한다:\n" + "\n".join(violations)


def test_every_package_is_listed() -> None:
    folders = {p.name for p in AI.iterdir() if p.is_dir() and (p / "__init__.py").exists()}
    assert folders == OURS, f"의존 방향을 정하지 않은 패키지: {sorted(folders ^ OURS)}"
