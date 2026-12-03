"""정규화한 본문의 지문(해시)과 줄 단위 차이."""

from __future__ import annotations

import difflib
import hashlib
from collections.abc import Sequence


def text_hash(lines: Sequence[str]) -> str:
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()


def line_diff(old: Sequence[str], new: Sequence[str], context: int = 1) -> list[dict]:
    """바뀐 구간마다 삭제·추가된 줄과 앞뒤 문맥을 돌려준다."""
    matcher = difflib.SequenceMatcher(None, list(old), list(new), autojunk=False)
    hunks = []
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        if op == "equal":
            continue
        hunks.append(
            {
                "op": op,  # replace, delete, insert
                "removed": list(old[i1:i2]),
                "added": list(new[j1:j2]),
                "context_before": list(new[max(0, j1 - context) : j1]),
                "context_after": list(new[j2 : j2 + context]),
            }
        )
    return hunks
