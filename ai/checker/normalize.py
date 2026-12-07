"""본문 줄 정규화: 표기만 다르고 의미가 같은 변경을 없앤다."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

_ZERO_WIDTH = re.compile(r"[​‌‍⁠﻿]")
_SPACES = re.compile(r"\s+")
_QUOTES = str.maketrans({"“": '"', "”": '"', "„": '"', "‘": "'", "’": "'", "＂": '"'})
# 일본어 '개월' 표기 통일(ヶ月, ケ月, カ月, か月).
_MONTHS = re.compile(r"(\d)\s*[ヶケカか]\s*月")


def normalize_line(line: str) -> str:
    """전각 숫자·기호(NFKC), 보이지 않는 문자, 공백, 개월 표기를 통일한다."""
    line = unicodedata.normalize("NFKC", line)
    line = _ZERO_WIDTH.sub("", line)
    line = _MONTHS.sub(r"\1か月", line)
    return _SPACES.sub(" ", line).strip()


def squash(text: str) -> str:
    """인용 대조용: 전각·따옴표 모양·공백·대소문자를 무시한다.

    점검기의 인용 확인, Delta v2 근거 발췌 확인, 연구 에이전트의 발췌 확인이 같은 규칙을 쓴다.
    """
    text = unicodedata.normalize("NFKC", text).translate(_QUOTES)
    return _SPACES.sub("", text).casefold()


def normalize_blocks(
    blocks: Iterable[str],
    ignore: Iterable[re.Pattern[str]] = (),
    strip: Iterable[re.Pattern[str]] = (),
) -> tuple[list[str], list[str]]:
    """정규화한 줄 목록과, ignore 규칙에 걸려 뺀 줄 목록을 돌려준다.

    strip 규칙은 줄 안의 표시(예: "NEW!")만 지우고, ignore 규칙은 줄 전체를 뺀다.
    """
    patterns = tuple(ignore)
    markers = tuple(strip)
    kept: list[str] = []
    dropped: list[str] = []
    for block in blocks:
        line = normalize_line(block)
        for marker in markers:
            line = marker.sub("", line)
        line = _SPACES.sub(" ", line).strip()
        if not line:
            continue
        if any(p.search(line) for p in patterns):
            dropped.append(line)
        else:
            kept.append(line)
    return kept, dropped
