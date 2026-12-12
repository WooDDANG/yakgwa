"""목적지 분류를 검토하지 않은 품목의 기준이 가장 엄격한 분류보다 느슨해지는지 본다.

사람이 그 나라의 분류를 검토하지 않은 품목(`UNREVIEWED`)에는 분류별 기준 가운데 가장 엄격한 값을
쓴다(#175: 틀려도 엄격한 쪽으로만 틀린다). 규정 파일에는 값만 적혀 있어서, 공식 페이지의 한 줄이
처방약과 검토 안 됨의 기준을 함께 늘리거나 다른 분류만 엄격해지면 이 관계가 깨진다. 값은 여기서
고치지 않고 사람이 정한다.
"""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from pathlib import PurePosixPath
from typing import NamedTuple

from core.delta_v2 import REGULATIONS_REF

UNREVIEWED = "UNREVIEWED"


class LooserLimit(NamedTuple):
    path: str  # 검토 안 됨 기준의 규정 파일
    days: float  # 수정안을 적용한 뒤의 값
    strictest: float  # 다른 분류의 기준 가운데 가장 엄격한 값

    @property
    def rule_id(self) -> str:
        return PurePosixPath(self.path).stem


def _class_limits(files: Mapping[str, bytes | None]) -> Iterator[tuple[str, str, float]]:
    """목적지 분류를 대상으로 하는 며칠분 기준: (규정 파일, 목적지 분류, 일수)"""
    for path, content in files.items():
        if content is None or not (path.startswith(REGULATIONS_REF) and path.endswith(".json")):
            continue
        rule = json.loads(content)
        if (
            rule["ruleType"] == "days_supply_limit"
            and rule["target"]["type"] == "DESTINATION_CLASS"
        ):
            yield path, rule["target"]["destinationClass"], rule["parameters"]["maxDays"]


def looser_limits(
    base: Mapping[str, bytes], files: Mapping[str, bytes | None]
) -> Iterator[LooserLimit]:
    """수정안(files)을 적용하면 가장 엄격한 분류보다 느슨해지는 검토 안 됨 기준.

    수정안이 분류별 기준을 바꾼 나라만 본다.
    """
    before = {path: base[path] for path in files if path in base}
    touched = {PurePosixPath(path).parent for path, *_ in _class_limits(before)}
    touched |= {PurePosixPath(path).parent for path, *_ in _class_limits(files)}
    limits = [
        limit
        for limit in _class_limits({**base, **files})
        if PurePosixPath(limit[0]).parent in touched
    ]
    for path, name, days in limits:
        if name != UNREVIEWED:
            continue
        country = PurePosixPath(path).parent
        others = [d for p, n, d in limits if n != name and PurePosixPath(p).parent == country]
        if others and days > min(others):
            yield LooserLimit(path, days, min(others))
