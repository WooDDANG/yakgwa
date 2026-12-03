"""모델이 쓴 코드의 정적 검사(계획서 6.5절 2단계). 샌드박스에서 돌리기 전에 코드로 막는다.

- 파일은 정해진 두 곳(새 조건 처리기와 그 시험)만 쓸 수 있다.
- import는 허용 목록만, 입출력·네트워크·시계·난수·동적 실행은 쓸 수 없다.
- 형식만 지우는 TypeScript만 쓴다(Node가 그대로 실행할 수 있게).
"""

from __future__ import annotations

import re

from patcher.target import CONDITION_TYPE, ConditionSpec

MAX_HANDLER_CHARS = 12_000
MAX_TEST_CHARS = 20_000
MIN_TEST_CASES = 4
IMPORT = re.compile(r"""^\s*import\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']""", re.M)
FORBIDDEN = (
    (r"\brequire\s*\(", "require를 쓸 수 없다"),
    (r"\bimport\s*\(", "동적 import를 쓸 수 없다"),
    (r"\bprocess\b", "process를 쓸 수 없다"),
    (r"\bglobalThis\b", "globalThis를 쓸 수 없다"),
    (r"\beval\s*\(|\bFunction\s*\(", "코드를 실행하는 eval·Function을 쓸 수 없다"),
    (r"\bfetch\s*\(|XMLHttpRequest|WebSocket", "네트워크를 쓸 수 없다"),
    (r"\bset(Timeout|Interval|Immediate)\s*\(", "타이머를 쓸 수 없다"),
    (
        r"Date\.now\s*\(|new\s+Date\s*\(\s*\)",
        "현재 시각을 쓸 수 없다(여행일 input.travelDate를 쓴다)",
    ),
    (r"Math\.random", "난수를 쓸 수 없다"),
    (r"\bconsole\.", "console을 쓸 수 없다"),
    (r"\benum\s+\w|\bnamespace\s+\w|\bdeclare\s+", "enum·namespace·declare를 쓸 수 없다"),
    (r"@ts-(ignore|expect-error|nocheck)", "타입 검사를 끄는 주석을 쓸 수 없다"),
    (r"\.(only|skip|todo)\s*\(", "시험을 건너뛰게 할 수 없다"),
)


def handler_path(module: str) -> str:
    return f"be/src/policies/conditions/{module}.ts"


def test_path(module: str) -> str:
    return f"be/tests/policies/conditions/{module}.test.ts"


def check_code(answer: dict, conditions: dict[str, ConditionSpec]) -> list[str]:
    """모델 답(코드 패치)의 문제 목록. 비었으면 통과."""
    errors = []
    name = answer.get("condition_type", "")
    if not CONDITION_TYPE.fullmatch(name):
        errors.append(f"condition_type {name!r}이 형식(대문자·숫자·밑줄, 3~40자)에 맞지 않는다")
        return errors
    if name in conditions:
        errors.append(f"condition_type {name}은 이미 있다. 새 이름을 쓴다")
    module = name.lower()
    if answer.get("value_kind") == "number" and not answer.get("units"):
        errors.append("value_kind가 number면 units에 처리하는 단위를 적는다")
    if len(answer.get("units") or []) > 10 or any(len(u) > 20 for u in answer.get("units") or []):
        errors.append("units는 짧은 단위 10개까지")
    handler = answer.get("handler_ts", "")
    test = answer.get("test_ts", "")
    errors += _check_file(
        handler, handler_path(module), MAX_HANDLER_CHARS, {"../types.ts", "./_util.ts"}
    )
    if not re.search(r"export\s+const\s+handle\s*(:\s*ConditionHandler)?\s*=", handler):
        errors.append(f"{handler_path(module)}: export const handle: ConditionHandler가 없다")
    allowed_in_test = {
        "vitest",
        "../_helpers.ts",
        f"../../../src/policies/conditions/{module}.ts",
        "../../../src/policies/types.ts",
    }
    errors += _check_file(test, test_path(module), MAX_TEST_CHARS, allowed_in_test)
    cases = len(re.findall(r"\b(?:it|test)\s*\(", test))
    if cases < MIN_TEST_CASES:
        errors.append(f"{test_path(module)}: 시험이 {cases}개다. {MIN_TEST_CASES}개 이상 쓴다")
    if f"conditions/{module}.ts" not in test:
        errors.append(f"{test_path(module)}: 새 처리기({module}.ts)를 불러 시험하지 않는다")
    return errors


def _check_file(text: str, path: str, limit: int, allowed: set[str]) -> list[str]:
    if not text.strip():
        return [f"{path}: 내용이 없다"]
    errors = []
    if len(text) > limit:
        errors.append(f"{path}: {len(text)}자로 너무 길다(한도 {limit}자)")
    for source in IMPORT.findall(text):
        if source not in allowed:
            errors.append(
                f"{path}: import {source!r}는 쓸 수 없다(허용: {', '.join(sorted(allowed))})"
            )
    for pattern, message in FORBIDDEN:
        if re.search(pattern, text):
            errors.append(f"{path}: {message}")
    return errors
