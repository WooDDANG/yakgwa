"""LLM 프롬프트 템플릿을 읽는다(#358).

프롬프트 본문은 코드가 아니라 `ai/prompts/<이름>.txt`에 둔다. 끼워 넣을 값은 템플릿에서
`{{이름}}`(영문·숫자·밑줄)으로 적는다. 템플릿 안의 홑 중괄호(JSON 예시 등)는 그대로 둔다.
같은 꼴의 글(`{{id}}` 같은 Mustache 예시)을 본문에 그대로 쓰는 방법은 없다. 자리표시자로 읽혀
값이 없으면 불러올 때 PromptError가 난다. 프롬프트를 쓰는 모듈은 가져올 때 템플릿을 읽으므로
`ai/prompts/`가 없으면 가져오는 순간 실패한다(빨리 알리려는 것이다).

템플릿은 파일에 적힌 글자 그대로 쓴다(앞뒤 공백·줄바꿈을 다듬지 않는다). 모델에 보내는 최종
문자열이 바뀌면 응답 캐시가 맞지 않으므로 파일을 고칠 때는 이 점에 주의한다.
"""

from __future__ import annotations

import re
from pathlib import Path

PROMPTS_DIR = Path(__file__).resolve().parents[1] / "prompts"

_PLACEHOLDER = re.compile(r"\{\{(\w+)\}\}")


class PromptError(ValueError):
    """템플릿이 없거나, 자리표시자와 넘긴 값이 맞지 않는다."""


def load_prompt(name: str, /, **values: str) -> str:
    """`prompts/<name>.txt`를 읽어 자리표시자를 값으로 채운다.

    템플릿에 있는 자리표시자의 값이 없거나, 템플릿에 없는 값을 넘기면 PromptError다.
    값 안의 `{{…}}`는 다시 채우지 않는다.
    """
    if not re.fullmatch(r"[a-z0-9_]+", name):
        raise PromptError(f"프롬프트 이름이 올바르지 않다: {name!r}")
    path = PROMPTS_DIR / f"{name}.txt"
    try:
        template = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise PromptError(f"프롬프트 템플릿이 없다: {path}") from None

    wanted = set(_PLACEHOLDER.findall(template))
    missing, extra = wanted - values.keys(), values.keys() - wanted
    if missing:
        raise PromptError(f"{name}: 채우지 않은 자리표시자 {sorted(missing)}")
    if extra:
        raise PromptError(f"{name}: 템플릿에 없는 값 {sorted(extra)}")
    return _PLACEHOLDER.sub(lambda match: values[match.group(1)], template)
