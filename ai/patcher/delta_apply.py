"""Delta v2를 정책 원본의 규정 파일이나 성분군 파일에 적용해 DATA 수정안을 만든다
(#288·#326, 설계서 §8.4·§8.5).

실제 저장소 작업 트리에는 쓰지 않는다. 기준 커밋(`basePolicyCommit`)에서 읽은 저장소 사본
(`runner.repo_snapshot`)에 delta를 적용하고, 사본을 격리 검증 샌드박스(`RepoRunner`)에서 정책 적재
검증(`parsePolicyFiles`: 규정 스키마, 규칙 유형별 `parameters` 모양, 출처·성분군 참조)과 BE 정책
시험으로 검증한 뒤, 바뀐 파일과 diff를 HITL 승인 게이트에 올릴 수정안으로 돌려준다(ADR-0001:
AI는 수정안만 제안한다).

적용하지 않고 사람 확인 필요(ESCALATED)로 넘기는 경우:
- 승인 가능이 아닌 delta(`delta_v2.check_delta`의 errors·blockers: 계약 위반, 근거 발췌 불일치,
  시행일 미확인, 미해결 질문, 가상 규칙)
- 기준 커밋의 값과 `before`가 다른 delta(낡은 delta). ADD는 기준 커밋에 그 파일이 없어야 하고,
  REMOVE는 기준 커밋의 파일 전체가 `before`와 같아야 한다. 성분군 구성원 변경(`/ingredients`)은
  기준 커밋의 구성원 목록 전체가 `before`와 같아야 한다.
- DATA 허용 경로(`DATA_POINTERS`) 밖을 바꾸는 UPDATE. 규칙 유형(`ruleType`)·방향(`direction`)·
  적용 대상 유형을 바꾸는 일은 규정의 의미를 바꾸므로 DATA로 적용하지 않는다.
- 대체(REPLACED) 근거의 대체 규정(성분군 delta면 대체 성분군)이 기준 커밋에 없는 REMOVE

성분군 파일은 계약이 구성원 목록(`/ingredients`)만 바꾸게 하므로 DATA 허용 경로를 따로 두지 않는다.
성분군의 구성원이 바뀌면 그 성분군을 쓰는 모든 규정이 적재 때 새 버전이 되므로, 정책 적재 검증과
BE 정책 시험이 그 규정들을 함께 검증한다. 같은 구성원이 두 번 들어간 성분군은 적용하지 않는다.

바뀐 규정 파일은 샌드박스에 넣기 전에 기준 커밋의 판정 엔진 capability 목록
(`contracts/capabilities/rule-types.json`, #268)으로 규칙 유형·적용 대상 유형·`parameters` 모양을
먼저 본다. 맞지 않으면 샌드박스를 돌리지 않고 검증 실패(FAILED)다.

REMOVE는 delta 계약이 폐지·대체 근거를 요구하므로, 웹페이지에서 글이 사라진 것만으로는 여기까지 오지
않는다(`deltas_from_check_result`가 사람 확인 필요로 넘긴다).
"""

from __future__ import annotations

import copy
import difflib
import json
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from jsonschema import Draft202012Validator

from checker.store import SnapshotStore
from patcher.delta_v2 import (
    INGREDIENT_GROUPS_REF,
    REGULATIONS_REF,
    check_delta,
    is_group_delta,
    target_path,
)
from patcher.runner import RepoRunner, ValidationResult, repo_snapshot
from patcher.target import REPO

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
# 판정 엔진의 capability 목록(#268). 기준 커밋의 것을 읽는다.
CAPABILITIES_REF = "contracts/capabilities/rule-types.json"


class Validator(Protocol):
    def validate(
        self, files: dict[str, bytes], format_paths: list[str] | tuple[str, ...] = ()
    ) -> tuple[ValidationResult, dict[str, bytes]]: ...


@dataclass
class DataProposal:
    """delta 하나의 적용 결과.

    status는 실행 결과의 말을 따른다. VALIDATED(검증 통과), FAILED(검증 실패: 수정안은 있지만
    capability 목록이나 정책 적재 검증, BE 정책 시험을 통과하지 못했거나 검증하지 못함
    (validation.error). capability 목록에서 걸리면 validation은 None), ESCALATED(사람 확인 필요:
    적용하지 않아 수정안이 없다).
    """

    delta_id: str
    status: str
    reasons: list[str] = field(default_factory=list)
    files: dict[str, bytes | None] = field(default_factory=dict)  # 바뀐 파일(None은 지운 파일)
    diff: str = ""
    validation: ValidationResult | None = None

    def as_dict(self) -> dict:
        return {
            "delta_id": self.delta_id,
            "status": self.status,
            "reasons": self.reasons,
            "changed_files": sorted(self.files),
            "diff": self.diff,
            "validation": self.validation.as_dict() if self.validation else None,
        }


class _Escalate(Exception):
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


_MISSING = object()


def _get(document, pointer: str):
    node = document
    for token in _tokens(pointer):
        if isinstance(node, dict) and token in node:
            node = node[token]
        elif isinstance(node, list) and _INDEX.match(token) and int(token) < len(node):
            node = node[int(token)]
        else:
            return _MISSING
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
    parent = _get(document, pointer.rsplit("/", 1)[0])
    last = _tokens(pointer)[-1]
    if isinstance(parent, dict):
        return True
    return isinstance(parent, list) and bool(_INDEX.match(last)) and int(last) < len(parent)


def allowed(pointer: str) -> bool:
    return any(pointer == p or pointer.startswith(p + "/") for p in DATA_POINTERS)


def _overlaps(a: str, b: str) -> bool:
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


def dump(document) -> bytes:
    """규정 파일 내용. 저장소 서식(Prettier)은 검증 샌드박스가 맞춘다."""
    return (json.dumps(document, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


# 적용 --------------------------------------------------------------------------
def _base_regulation(base: dict[str, bytes], path: str):
    content = base.get(path)
    if content is None:
        return None
    try:
        return json.loads(content)
    except ValueError as exc:
        raise _Escalate(f"기준 커밋의 {path}를 JSON으로 읽지 못했다: {exc}") from exc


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
    """기준 커밋의 저장소 사본(base)에 delta를 적용한 파일들. 적용하면 안 되면 _Escalate."""
    group = is_group_delta(delta)
    path = target_path(delta)
    current = _base_regulation(base, path)
    op = delta["op"]
    if op == "ADD":
        if current is not None:
            raise _Escalate(f"기준 커밋에 {path}가 이미 있다")
        after = delta["proposedChanges"][0]["after"]
        if group and _duplicate_members(after):
            raise _Escalate(
                f"성분군에 같은 구성원이 두 번 있다: {', '.join(_duplicate_members(after))}"
            )
        return {path: dump(after)}
    if current is None:
        raise _Escalate(f"기준 커밋에 {path}가 없다")
    if op == "REMOVE":
        if not same_json(current, delta["proposedChanges"][0]["before"]):
            raise _Escalate(f"before가 기준 커밋의 {path}와 다르다(낡은 delta)")
        replaced_by = delta["removal"].get("replacedBy")
        if replaced_by is not None and not _replacement_exists(delta, base, replaced_by):
            kind = "성분군" if group else "규정"
            raise _Escalate(f"대체 {kind} {replaced_by}가 기준 커밋에 없다")
        return {path: None}
    # UPDATE(성분군은 계약이 구성원 목록 밖을 막는다)
    changes = delta["proposedChanges"]
    outside = [] if group else [c["path"] for c in changes if not allowed(c["path"])]
    if outside:
        raise _Escalate(
            f"DATA 허용 경로 밖을 바꾼다: {', '.join(outside)} "
            f"(허용: {', '.join(DATA_POINTERS)}와 그 아래)"
        )
    for i, a in enumerate(changes):
        for b in changes[i + 1 :]:
            if _overlaps(a["path"], b["path"]):
                raise _Escalate(f"변경 경로가 겹친다: {a['path']}, {b['path']}")
    stale = []
    for change in changes:
        value = _get(current, change["path"])
        if value is _MISSING:
            # 없는 위치는 before가 null이고 부모가 있을 때만 새로 쓴다
            if change["before"] is not None or not _parent_exists(current, change["path"]):
                stale.append(f"{change['path']}(기준 커밋에 없음)")
        elif not same_json(value, change["before"]):
            stale.append(f"{change['path']}(기준 커밋 {json.dumps(value, ensure_ascii=False)})")
    if stale:
        raise _Escalate(f"before가 기준 커밋의 값과 다르다(낡은 delta): {', '.join(stale)}")
    updated = copy.deepcopy(current)
    for change in changes:
        _set(updated, change["path"], copy.deepcopy(change["after"]))
    if same_json(updated, current):
        raise _Escalate(f"적용해도 {'성분군' if group else '규정'} 파일이 바뀌지 않는다")
    if group and _duplicate_members(updated):
        raise _Escalate(
            f"성분군에 같은 구성원이 두 번 있다: {', '.join(_duplicate_members(updated))}"
        )
    return {path: dump(updated)}


def capability_errors(base: dict[str, bytes], files: dict[str, bytes | None]) -> list[str]:
    """바뀐 규정 파일이 기준 커밋의 capability 목록에 맞는지(규칙 유형, 적용 대상 유형, parameters).

    정책 적재 검증과 같은 조건을 샌드박스 없이 먼저 본다. capability 목록이 없는 기준 커밋이면 보지
    않고 정책 적재 검증에 맡긴다.
    """
    if CAPABILITIES_REF not in base:
        return []
    capabilities = {
        item["ruleType"]: item for item in json.loads(base[CAPABILITIES_REF])["ruleTypes"]
    }
    errors = []
    for path, content in sorted(files.items()):
        # 성분군 파일은 규칙 유형이 없다. 그 성분군을 쓰는 규정은 정책 적재 검증이 본다
        if content is None or not path.startswith(f"{REGULATIONS_REF}/"):
            continue
        document = json.loads(content)
        rule_type = document.get("ruleType")
        capability = capabilities.get(rule_type)
        if capability is None:
            errors.append(f"{path}: 판정 엔진에 없는 ruleType {rule_type}")
            continue
        target_type = (document.get("target") or {}).get("type")
        if target_type not in capability["acceptedTargets"]:
            errors.append(
                f"{path}: target.type {target_type}은 {rule_type}의 적용 대상 유형이 아님"
            )
        for error in Draft202012Validator(capability["parameters"]).iter_errors(
            document.get("parameters")
        ):
            where = "/".join(map(str, error.absolute_path))
            errors.append(
                f"{path}: parameters{'/' + where if where else ''}가 {rule_type} 형식과 맞지 않음"
                f"({error.message})"
            )
    return errors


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


def apply_delta(
    delta: dict,
    *,
    store: SnapshotStore,
    root: Path = REPO,
    validator: Validator | None = None,
) -> DataProposal:
    """Delta v2 하나로 DATA 수정안을 만든다. 저장소(root)는 기준 커밋에서 읽기만 한다.

    store는 점검기가 원문 스냅샷을 저장한 곳(근거 발췌 확인), validator는 기준 커밋의 저장소 사본에
    수정안을 덮어쓴 것을 검증한다(기본은 RepoRunner).
    """
    delta_id = str(delta.get("id") if isinstance(delta, dict) else None)
    check = check_delta(delta, store)
    if not check.approvable:
        return DataProposal(delta_id, "ESCALATED", [*check.errors, *check.blockers])
    try:
        base = repo_snapshot(root, delta["basePolicyCommit"])
    except subprocess.CalledProcessError:
        return DataProposal(
            delta_id, "ESCALATED", [f"기준 커밋 {delta['basePolicyCommit']}을 찾지 못했다"]
        )
    try:
        files = changed_files(delta, base)
    except _Escalate as exc:
        return DataProposal(delta_id, "ESCALATED", [str(exc)])

    errors = capability_errors(base, files)
    if errors:
        return DataProposal(delta_id, "FAILED", errors, files, unified_diff(base, files))
    work = {**base, **{p: c for p, c in files.items() if c is not None}}
    for path in [p for p, c in files.items() if c is None]:
        work.pop(path)
    format_paths = [p for p, c in files.items() if c is not None]
    result, formatted = (validator or RepoRunner()).validate(work, format_paths)
    files = {**files, **{p: formatted[p] for p in format_paths if p in formatted}}
    status = "VALIDATED" if result.ok else "FAILED"
    reasons = [] if result.ok else [line for line in result.feedback().splitlines() if line]
    return DataProposal(delta_id, status, reasons, files, unified_diff(base, files), result)
