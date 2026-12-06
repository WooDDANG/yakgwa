"""정규화한 본문의 지문(해시)과 줄 단위 차이."""

from __future__ import annotations

import difflib
import hashlib
from collections.abc import Mapping, Sequence


def text_hash(lines: Sequence[str]) -> str:
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()


def _hunk_title(titles: Mapping[int, str], j1: int, j2: int) -> str | None:
    """바뀐 구간의 새 판 줄이 목록 항목이면 그 목록의 제목.

    삭제만 있는 구간은 새 판에 줄이 없어서, 지운 자리 바로 앞뒤 줄이 목록 항목이면 그 제목을 쓴다.
    """
    for j in range(j1, j2) if j2 > j1 else (j1 - 1, j1):
        if j in titles:
            return titles[j]
    return None


def line_diff(
    old: Sequence[str],
    new: Sequence[str],
    context: int = 1,
    titles: Mapping[int, str] | None = None,
) -> list[dict]:
    """바뀐 구간마다 삭제·추가된 줄과 앞뒤 문맥을 돌려준다.

    titles(새 판의 줄 번호 → 그 줄이 속한 목록의 제목)를 주면 목록 항목이 바뀐 구간에
    list_title을 붙인다.
    """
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
        title = _hunk_title(titles or {}, j1, j2)
        if title:
            hunks[-1]["list_title"] = title
    return hunks
