"""정책 원본 JSON의 필드 단위 전·후 비교(변경 보고서의 `policy_diff`).

글자 diff가 아니라 읽은 JSON 값을 비교하므로 줄 모양(들여쓰기, 배열 줄 나눔)만 다른 파일은 변경이
아니다. `path`는 JSON Pointer다. 길이가 같은 목록은 자리마다 비교하고, 길이가 다르면 빠진 항목과
더한 항목을 `<목록>/-`에 적는다.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import PurePosixPath

_MISSING = object()


def _fields(path: str, before, after) -> list[dict]:
    if isinstance(before, dict) and isinstance(after, dict):
        keys = dict.fromkeys([*before, *after])
        return [
            field
            for key in keys
            for field in _fields(
                f"{path}/{key.replace('~', '~0').replace('/', '~1')}",
                before.get(key, _MISSING),
                after.get(key, _MISSING),
            )
        ]
    if isinstance(before, list) and isinstance(after, list):
        if len(before) == len(after):
            return [
                field
                for index, pair in enumerate(zip(before, after, strict=True))
                for field in _fields(f"{path}/{index}", *pair)
            ]
        removed, added = list(before), []
        for value in after:
            if value in removed:
                removed.remove(value)
            else:
                added.append(value)
        return [{"path": f"{path}/-", "before": value, "after": None} for value in removed] + [
            {"path": f"{path}/-", "before": None, "after": value} for value in added
        ]
    if before == after and type(before) is type(after):
        return []
    return [
        {
            "path": path or "/",
            "before": None if before is _MISSING else before,
            "after": None if after is _MISSING else after,
        }
    ]


def policy_diff(base: Mapping[str, bytes], files: Mapping[str, bytes | None]) -> list[dict] | None:
    """바뀐 파일(None은 삭제)의 필드 목록. JSON이 아닌 파일이 있으면 None(글자 diff를 보여 준다)."""
    result = []
    for path, content in sorted(files.items()):
        old = base.get(path)
        try:
            before = {} if old is None else json.loads(old)
            after = {} if content is None else json.loads(content)
        except ValueError:
            return None
        kind = "ADDED" if old is None else "REMOVED" if content is None else "MODIFIED"
        if fields := _fields("", before, after):
            result.append(
                {"file": path, "id": PurePosixPath(path).stem, "kind": kind, "fields": fields}
            )
    return result
