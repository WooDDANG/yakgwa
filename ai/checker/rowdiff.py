"""표 출처의 두 판을 행 단위로 비교한다.

행 맞추기 순서:
1. key가 같은 행
2. 별명(aliases)을 공유하는 행 묶음: 1:1이면 변경, 1:여러 개면 분리(split), 여러 개:1이면 병합
3. 남은 행 중 이름이 아주 비슷한 쌍: 오타 수정 같은 이름 변경 후보(사람이 확인)

나머지는 추가·삭제다. 삭제는 규칙 삭제 제안으로 이어지므로, 이름 변경 후보나 분리로
설명되는 행은 삭제로 보내지 않는다.
"""

from __future__ import annotations

import difflib
import hashlib
import json
from collections.abc import Iterable

# 비교하지 않는 필드: 대조용 키, 근거 표시, 쪽 번호(행이 늘면 쪽이 밀린다),
# 표기 단위(amount_mg로 비교한다).
NOT_COMPARED = frozenset({"key", "aliases", "page", "text", "amount", "unit"})
RENAME_SIMILARITY = 0.85


def comparable(row: dict) -> dict:
    return {k: v for k, v in row.items() if k not in NOT_COMPARED}


def rows_fingerprint(rows: Iterable[dict]) -> str:
    items = sorted(json.dumps(comparable(r), sort_keys=True, ensure_ascii=False) for r in rows)
    return hashlib.sha256("\n".join(items).encode("utf-8")).hexdigest()


def changed_fields(old: dict, new: dict) -> dict:
    a, b = comparable(old), comparable(new)
    return {
        f: {"old": a.get(f), "new": b.get(f)}
        for f in sorted(a.keys() | b.keys())
        if a.get(f) != b.get(f)
    }


def _alias_groups(old: list[dict], new: list[dict]) -> list[tuple[list[dict], list[dict]]]:
    """별명을 공유하는 행끼리 묶는다(연결 요소). 각 묶음은 (이전 행들, 새 행들)."""
    nodes = [("old", i) for i in range(len(old))] + [("new", j) for j in range(len(new))]
    parent = {node: node for node in nodes}

    def find(node):
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    owner: dict[str, tuple[str, int]] = {}
    for side, rows in (("old", old), ("new", new)):
        for index, row in enumerate(rows):
            for alias in row["aliases"]:
                if alias in owner:
                    parent[find((side, index))] = find(owner[alias])
                else:
                    owner[alias] = (side, index)
    groups: dict[tuple[str, int], tuple[list[dict], list[dict]]] = {}
    for side, index in nodes:
        group = groups.setdefault(find((side, index)), ([], []))
        (group[0] if side == "old" else group[1]).append(
            old[index] if side == "old" else new[index]
        )
    return list(groups.values())


def diff_rows(old: list[dict], new: list[dict]) -> dict:
    result: dict[str, list] = {
        "added": [],
        "removed": [],
        "updated": [],
        "split": [],  # 이전 행 하나가 새 판에서 여러 행으로 나뉨
        "merged": [],  # 이전 여러 행이 새 판에서 한 행으로 합쳐짐
        "possible_renames": [],
    }

    def record_pair(a: dict, b: dict) -> None:
        fields = changed_fields(a, b)
        if fields:
            result["updated"].append({"old": a, "new": b, "fields": fields})

    # 1. key가 같은 행(양쪽에서 유일할 때)
    new_by_key: dict[str, list[dict]] = {}
    for row in new:
        new_by_key.setdefault(row["key"], []).append(row)
    old_keys = [row["key"] for row in old]
    old_left, matched_new = [], set()
    for row in old:
        candidates = new_by_key.get(row["key"], [])
        if len(candidates) == 1 and old_keys.count(row["key"]) == 1:
            record_pair(row, candidates[0])
            matched_new.add(id(candidates[0]))
        else:
            old_left.append(row)
    new_left = [row for row in new if id(row) not in matched_new]

    # 2. 별명을 공유하는 묶음
    only_old, only_new = [], []
    for olds, news in _alias_groups(old_left, new_left):
        if olds and news:
            if len(olds) == 1 and len(news) == 1:
                record_pair(olds[0], news[0])
            elif len(olds) == 1:
                result["split"].append({"old": olds[0], "new": news})
            else:
                result["merged"].append({"old": olds, "new": news})
        else:
            only_old.extend(olds)
            only_new.extend(news)

    # 3. 이름이 아주 비슷한 쌍(서로 가장 비슷할 때만)
    def best(row: dict, others: list[dict]) -> tuple[float, dict | None]:
        scored = [
            (difflib.SequenceMatcher(None, row["key"], other["key"]).ratio(), other)
            for other in others
        ]
        return max(scored, key=lambda item: item[0], default=(0.0, None))

    renamed_new = set()
    for row in only_old:
        score, other = best(row, [r for r in only_new if id(r) not in renamed_new])
        if other is not None and score >= RENAME_SIMILARITY and best(other, only_old)[1] is row:
            renamed_new.add(id(other))
            result["possible_renames"].append(
                {
                    "old": row,
                    "new": other,
                    "similarity": round(score, 3),
                    "fields": changed_fields(row, other),
                }
            )
        else:
            result["removed"].append(row)
    result["added"] = [row for row in only_new if id(row) not in renamed_new]
    return result


def is_empty(diff: dict) -> bool:
    return not any(diff.values())
