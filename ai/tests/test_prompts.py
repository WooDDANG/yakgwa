"""LLM 프롬프트 템플릿(#358).

모델에 보내는 최종 프롬프트가 템플릿으로 옮기기 전과 글자 하나까지 같아야 응답 캐시와
`tests/fixtures/llm/`의 실제 답 시험 자료가 그대로 맞는다. 기준 문자열은 옮기기 전 코드가 만든
것을 `tests/fixtures/prompts/`에 저장해 두었다.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

import llm.prompts as prompts
from checker.triage import system_prompt
from llm.prompts import PromptError, load_prompt
from patcher.codegen import SYSTEM as CODEGEN_SYSTEM
from researcher.agent import SYSTEM_PROMPT as RESEARCH_SYSTEM

AI = Path(__file__).resolve().parents[1]
GOLDEN = Path(__file__).parent / "fixtures" / "prompts"


def golden(name: str) -> str:
    return (GOLDEN / name).read_text(encoding="utf-8")


def test_triage_prompt_is_unchanged():
    assert system_prompt("Japan") == golden("triage_system.japan.txt")


def test_codegen_prompt_is_unchanged():
    assert CODEGEN_SYSTEM == golden("codegen_system.txt")


def test_research_prompt_is_unchanged():
    assert RESEARCH_SYSTEM == golden("research_system.txt")


def test_triage_country_is_filled_in():
    other = system_prompt("the United Kingdom")
    assert "carrying medicines into the United Kingdom for a travel app" in other
    assert "Japan" not in other
    assert "{{" not in other


def test_single_braces_in_a_template_are_kept(tmp_path, monkeypatch):
    (tmp_path / "demo.txt").write_text('{name, argumentsJson} and {"a": {{x}}}', encoding="utf-8")
    monkeypatch.setattr(prompts, "PROMPTS_DIR", tmp_path)
    assert load_prompt("demo", x="1") == '{name, argumentsJson} and {"a": 1}'


def test_values_are_not_filled_in_again(tmp_path, monkeypatch):
    (tmp_path / "demo.txt").write_text("{{a}} {{b}}", encoding="utf-8")
    monkeypatch.setattr(prompts, "PROMPTS_DIR", tmp_path)
    assert load_prompt("demo", a="{{b}}", b="x") == "{{b}} x"


def test_missing_template_fails():
    with pytest.raises(PromptError, match="템플릿이 없다"):
        load_prompt("no_such_prompt")


@pytest.mark.parametrize("name", ["../triage_system", "Triage", "a/b", ""])
def test_bad_template_name_fails(name):
    with pytest.raises(PromptError, match="이름이 올바르지 않다"):
        load_prompt(name)


def test_unfilled_placeholder_fails():
    with pytest.raises(PromptError, match=r"채우지 않은 자리표시자 \['conditions'\]"):
        load_prompt("triage_system", country="Japan")


def test_value_without_placeholder_fails():
    with pytest.raises(PromptError, match=r"템플릿에 없는 값 \['typo'\]"):
        load_prompt("codegen_system", typo="x")


def test_prompt_bodies_are_not_left_in_code():
    """프롬프트 본문은 템플릿 파일에만 있다: 코드의 긴 문자열 상수 중 템플릿 글을 담은 것이 없다."""
    templates = [p.read_text(encoding="utf-8") for p in (AI / "prompts").glob("*.txt")]
    assert len(templates) == 3
    needles = [line.strip() for text in templates for line in text.splitlines() if len(line) > 60]
    offenders = []
    for path in sorted(AI.rglob("*.py")):
        if ".venv" in path.parts or "tests" in path.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                if any(needle in node.value for needle in needles):
                    offenders.append(f"{path.relative_to(AI)}:{node.lineno}")
    assert not offenders, f"프롬프트 본문이 코드에 남아 있다: {offenders}"
