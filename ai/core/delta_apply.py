"""승인 판정을 받은 Delta v2로 DATA 수정안을 만든다(#288·#326·#340, 설계서 §8.4·§8.5).

실제 저장소 작업 트리에는 쓰지 않는다. 승인 판정(`core.admission.admit`)이 기준 커밋
(`basePolicyCommit`)의 저장소 사본(`target.repo_snapshot`)에 delta를 적용해 둔 파일을 받아,
바뀐 파일과 diff를 수정안으로 돌려준다(ADR-0001: AI는 수정안만 제안한다).
수정안은 실행해 검증하지 않는다.

승인 가능이 아닌 판정은 적용하지 않고 사람 확인 필요(ESCALATED)로 넘긴다. 다만 capability 목록에
맞지 않는 판정(`UNSUPPORTED`)은 검증 실패(FAILED)다.

이 module에는 기준 커밋 사본에 delta를 적용하는 규칙(`changed_files`)이 있다. 적용하지 않는 경우:
- 기준 커밋의 값과 `before`가 다른 delta(낡은 delta). ADD는 기준 커밋에 그 파일이 없어야 하고,
  REMOVE는 기준 커밋의 파일 전체가 `before`와 같아야 한다. 성분군 구성원 변경(`/ingredients`)은
  기준 커밋의 구성원 목록 전체가 `before`와 같아야 한다.
- DATA 허용 경로(`DATA_POINTERS`) 밖을 바꾸는 UPDATE. 규칙 유형(`ruleType`)·방향(`direction`)·
  적용 대상 유형을 바꾸는 일은 규정의 의미를 바꾸므로 DATA로 적용하지 않는다.
- 대체(REPLACED) 근거의 대체 규정(성분군 delta면 대체 성분군)이 기준 커밋에 없는 REMOVE

성분군 파일은 계약이 구성원 목록(`/ingredients`)만 바꾸게 하므로 DATA 허용 경로를 따로 두지 않는다.
같은 구성원이 두 번 들어간 성분군은 적용하지 않는다.

REMOVE는 delta 계약이 폐지·대체 근거를 요구하므로, 웹페이지에서 글이 사라진 것만으로는 여기까지 오지
않는다(`deltas_from_check_result`가 사람 확인 필요로 넘긴다).
"""

from __future__ import annotations

import copy
import difflib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from core.delta_v2 import INGREDIENT_GROUPS_REF, REGULATIONS_REF, is_group_delta, target_path

if TYPE_CHECKING:
    from core.admission import Admission

# UPDATE가 DATA로 바꿀 수 있는 규정 파일 위치(JSON Pointer)와 그 아래.
# 이미 지원되는 규칙 유형·적용 대상 유형 안에서 값만 바꾼다(설계서 §8.5 DATA).
DATA_POINTERS = (
    "/parameters",
    "/effectiveFrom",
    "/effectiveTo",
    "/target/ingredients",
    "/target/ingredientGroup",
    "/evidence",
    "/nextActions",
)
_INDEX = re.compile(r"^(0|[1-9][0-9]*)$")
LINE_WIDTH = 80  # 저장소 서식의 줄 너비(.prettierrc의 printWidth)


@dataclass
class DataProposal:
    """delta 하나의 적용 결과.

    status는 실행 결과의 말을 따른다. UNVALIDATED(수정안은 있고 검증은 실행하지 않았다),
    FAILED(capability 목록에 맞지 않는다), ESCALATED(사람 확인 필요: 적용하지 않아 수정안이 없다).
    """

    delta_id: str
    status: str
    reasons: list[str] = field(default_factory=list)
    files: dict[str, bytes | None] = field(default_factory=dict)  # 바뀐 파일(None은 지운 파일)
    diff: str = ""


class Escalate(Exception):
    pass


# JSON 값 ------------------------------------------------------------------------
def same_json(a, b) -> bool:
    """JSON 값으로 같은가(1과 1.0은 같고, true와 1은 다르다)."""
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same_json(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same_json(x, y) for x, y in zip(a, b, strict=True))
    return type(a) is type(b) and a == b


def _tokens(pointer: str) -> list[str]:
    return [part.replace("~1", "/").replace("~0", "~") for part in pointer.split("/")[1:]]


MISSING = object()


def pointer_get(document, pointer: str):
    node = document
    for token in _tokens(pointer):
        if isinstance(node, dict) and token in node:
            node = node[token]
        elif isinstance(node, list) and _INDEX.match(token) and int(token) < len(node):
            node = node[int(token)]
        else:
            return MISSING
    return node


def _set(document, pointer: str, value) -> None:
    *parents, last = _tokens(pointer)
    node = document
    for token in parents:
        node = node[int(token)] if isinstance(node, list) else node[token]
    if isinstance(node, list):
        node[int(last)] = value
    else:
        node[last] = value


def _parent_exists(document, pointer: str) -> bool:
    parent = pointer_get(document, pointer.rsplit("/", 1)[0])
    last = _tokens(pointer)[-1]
    if isinstance(parent, dict):
        return True
    return isinstance(parent, list) and bool(_INDEX.match(last)) and int(last) < len(parent)


def allowed(pointer: str) -> bool:
    return any(pointer == p or pointer.startswith(p + "/") for p in DATA_POINTERS)


def _overlaps(a: str, b: str) -> bool:
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


def _width(text: str) -> int:
    """Prettier가 세는 글자 폭(한글·한자·가나는 두 칸)."""
    wide = sum(unicodedata.east_asian_width(char) in ("W", "F") for char in text)
    return len(text) + wide - sum(unicodedata.combining(char) > 0 for char in text)


def _one_line(value) -> str | None:
    """한 줄로 쓴 JSON. 빈 객체가 아닌 객체가 들어 있으면 늘 줄을 나누므로 None이다."""
    if isinstance(value, dict):
        return None if value else "{}"
    if isinstance(value, list):
        items = [_one_line(item) for item in value]
        return None if None in items else f"[{', '.join(items)}]"
    return json.dumps(value, ensure_ascii=False)


def _lines(value, indent: int, used: int) -> str:
    """JSON을 저장소 서식으로 쓴다. 배열만 줄 너비를 보고 나눈다.

    used는 그 줄에서 값의 앞뒤(들여쓰기, 이름, 쉼표)가 쓰는 폭이다. Prettier가 달리 쓰는 긴 숫자
    배열과 배열의 배열은 정책 원본에 없어 다루지 않는다.
    """
    line = _one_line(value)
    splits = isinstance(value, list) and value
    if line is not None and not (splits and used + _width(line) > LINE_WIDTH):
        return line
    inner = " " * (indent + 2)
    if isinstance(value, dict):
        names = [f"{json.dumps(name, ensure_ascii=False)}: " for name in value]
        brackets, items = "{}", list(value.values())
    else:
        names, brackets, items = [""] * len(value), "[]", value
    last = len(items) - 1
    body = ",\n".join(
        f"{inner}{name}{_lines(item, indent + 2, indent + 2 + _width(name) + (i < last))}"
        for i, (name, item) in enumerate(zip(names, items, strict=True))
    )
    return f"{brackets[0]}\n{body}\n{' ' * indent}{brackets[1]}"


def dump(document) -> bytes:
    """규정 파일 내용. 저장소의 서식 검사(Prettier)를 통과하고, 손대지 않은 줄은 그대로 남는다."""
    return (_lines(document, 0, 0) + "\n").encode("utf-8")


# 적용 --------------------------------------------------------------------------
def _base_regulation(base: dict[str, bytes], path: str):
    content = base.get(path)
    if content is None:
        return None
    try:
        return json.loads(content)
    except ValueError as exc:
        raise Escalate(f"기준 커밋의 {path}를 JSON으로 읽지 못했다: {exc}") from exc


def _replacement_exists(delta: dict, base: dict[str, bytes], replaced_by: str) -> bool:
    if is_group_delta(delta):
        return f"{INGREDIENT_GROUPS_REF}/{replaced_by}.json" in base
    return any(
        name.startswith(f"{REGULATIONS_REF}/") and name.endswith(f"/{replaced_by}.json")
        for name in base
    )


def _duplicate_members(document) -> list[str]:
    members = document.get("ingredients") if isinstance(document, dict) else None
    if not isinstance(members, list):
        return []
    seen: set = set()
    return [m for m in members if not isinstance(m, str) or m in seen or seen.add(m)]


def changed_files(delta: dict, base: dict[str, bytes]) -> dict[str, bytes | None]:
    """기준 커밋의 저장소 사본(base)에 delta를 적용한 파일들. 적용하면 안 되면 Escalate."""
    group = is_group_delta(delta)
    path = target_path(delta)
    current = _base_regulation(base, path)
    op = delta["op"]
    if op == "ADD":
        if current is not None:
            raise Escalate(f"기준 커밋에 {path}가 이미 있다")
        after = delta["proposedChanges"][0]["after"]
        if group and _duplicate_members(after):
            raise Escalate(
                f"성분군에 같은 구성원이 두 번 있다: {', '.join(_duplicate_members(after))}"
            )
        return {path: dump(after)}
    if current is None:
        raise Escalate(f"기준 커밋에 {path}가 없다")
    if op == "REMOVE":
        if not same_json(current, delta["proposedChanges"][0]["before"]):
            raise Escalate(f"before가 기준 커밋의 {path}와 다르다(낡은 delta)")
        replaced_by = delta["removal"].get("replacedBy")
        if replaced_by is not None and not _replacement_exists(delta, base, replaced_by):
            kind = "성분군" if group else "규정"
            raise Escalate(f"대체 {kind} {replaced_by}가 기준 커밋에 없다")
        return {path: None}
    # UPDATE(성분군은 계약이 구성원 목록 밖을 막는다)
    changes = delta["proposedChanges"]
    outside = [] if group else [c["path"] for c in changes if not allowed(c["path"])]
    if outside:
        raise Escalate(
            f"DATA 허용 경로 밖을 바꾼다: {', '.join(outside)} "
            f"(허용: {', '.join(DATA_POINTERS)}와 그 아래)"
        )
    for i, a in enumerate(changes):
        for b in changes[i + 1 :]:
            if _overlaps(a["path"], b["path"]):
                raise Escalate(f"변경 경로가 겹친다: {a['path']}, {b['path']}")
    stale = []
    for change in changes:
        value = pointer_get(current, change["path"])
        if value is MISSING:
            # 없는 위치는 before가 null이고 부모가 있을 때만 새로 쓴다
            if change["before"] is not None or not _parent_exists(current, change["path"]):
                stale.append(f"{change['path']}(기준 커밋에 없음)")
        elif not same_json(value, change["before"]):
            stale.append(f"{change['path']}(기준 커밋 {json.dumps(value, ensure_ascii=False)})")
    if stale:
        raise Escalate(f"before가 기준 커밋의 값과 다르다(낡은 delta): {', '.join(stale)}")
    updated = copy.deepcopy(current)
    for change in changes:
        _set(updated, change["path"], copy.deepcopy(change["after"]))
    if same_json(updated, current):
        raise Escalate(f"적용해도 {'성분군' if group else '규정'} 파일이 바뀌지 않는다")
    if group and _duplicate_members(updated):
        raise Escalate(
            f"성분군에 같은 구성원이 두 번 있다: {', '.join(_duplicate_members(updated))}"
        )
    return {path: dump(updated)}


def unified_diff(base: dict[str, bytes], files: dict[str, bytes | None]) -> str:
    """git apply로 적용할 수 있는 diff."""
    parts = []
    for path in sorted(files):
        before, after = base.get(path), files[path]
        old = before.decode("utf-8").splitlines(keepends=True) if before is not None else []
        new = after.decode("utf-8").splitlines(keepends=True) if after is not None else []
        header = [f"diff --git a/{path} b/{path}\n"]
        if before is None:
            header.append("new file mode 100644\n")
        elif after is None:
            header.append("deleted file mode 100644\n")
        body = difflib.unified_diff(
            old,
            new,
            fromfile=f"a/{path}" if before is not None else "/dev/null",
            tofile=f"b/{path}" if after is not None else "/dev/null",
        )
        parts.append("".join(header) + "".join(body))
    return "".join(parts)


def apply_delta(admission: Admission) -> DataProposal:
    """승인 판정 하나로 DATA 수정안을 만든다."""
    delta_id, base, files = admission.delta_id, admission.base, admission.files
    if not admission.approvable and not admission.unsupported:
        return DataProposal(delta_id, "ESCALATED", admission.reasons)
    status = "FAILED" if admission.unsupported else "UNVALIDATED"
    reasons = admission.reasons if admission.unsupported else []
    return DataProposal(delta_id, status, reasons, files, unified_diff(base, files))
