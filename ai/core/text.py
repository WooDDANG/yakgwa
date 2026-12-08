"""모델에 보여 주거나 기록에 남기는 글을 자르는 공용 함수."""

from __future__ import annotations


def clip(text: object, limit: int) -> str:
    """글자 수가 limit을 넘으면 앞 limit자에 `…`를 붙인다. 문자열이 아니면 문자열로 바꾼다."""
    text = str(text)
    return text if len(text) <= limit else text[:limit] + "…"
