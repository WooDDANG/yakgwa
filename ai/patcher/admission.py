"""Delta v2 승인 판정(admission, #340).

`admit(delta, store, base, commit=...)` 하나가 Delta v2 하나를 기준 커밋에 올려도 되는지 정한다.
호출자(유지보수 실행 `patcher.backend`, 점검 결과 변환기 `patcher.delta_v2`, 연구 에이전트
`researcher.agent`)는 시행일을 언제 어떻게 정하는지, 검사를 어떤 순서로 하는지 몰라도 된다.
적용·검증(`patcher.delta_apply.apply_delta`)은 이 판정(`Admission`)을 받는다.

판정은 정해진 순서로 하고 처음 걸린 것이 판정이 된다.

1. 시행일을 정한다(#325, ADR-0012). 근거마다 원문 일자 → 문서 메타데이터 → 수집 시점 순으로 처음
   있는 일자를 찾고(`checker.revision.source_date`), 근거가 여럿이면 가장 늦은 일자를 쓴다. 사람이
   확인한 시행일(CONFIRMED)과 이미 근거로 정한 시행일은 그대로 두고, 확인되지 않았거나(UNVERIFIED)
   불명(UNKNOWN)이면 덮어쓴다. 모델이 쓴 delta(`model_authored`)는 상태와 관계없이 덮어쓴다.
   새 규정(ADD)이면 후보 규정의 `effectiveFrom`도 같은 일자로 맞춘다(#326).
2. `STALE`: delta의 `basePolicyCommit`이 이 판정의 기준 커밋이 아니다.
3. `CODE`: 새 규정(성분군이 아닌 ADD)의 `ruleType`이 기준 커밋의 판정 엔진 capability 목록에
   없다(엔진에 없는 유형이 필요한 변경, 설계서 §8.5 CODE 경로).
4. `INVALID`: 계약(JSON Schema)이나 의미 검사를 통과하지 못했다. 의미 검사는 근거 발췌가 가리킨
   원문 스냅샷의 위치에서 찾아지는지, `beforeRuleRef`·`beforeGroupRef`가 대상 파일인지, UPDATE의
   변경 경로가 겹치지 않는지, ADD 후보 규정의 `effectiveFrom`이 시행일과 같은지, 근거로 정했다는
   시행일이 다시 계산한 일자와 같은지 본다.
5. `BLOCKED`: 미해결 질문이 있거나 만든 규칙(가상)이다. 또는 기준 커밋의 파일에 적용할 수 없다
   (`delta_apply.changed_files`: 낡은 before, DATA 허용 경로 밖 등).
6. `UNSUPPORTED`: 적용한 규정 파일이 기준 커밋의 capability 목록(규칙 유형, 적용 대상 유형,
   `parameters` 모양)에 맞지 않는다. 수정안은 있지만 검증 실패(FAILED)다.
7. `APPROVABLE`: 위에 걸리지 않았다. 적용한 파일을 검증 샌드박스에 넣는다.

시행일은 승인을 막지 않는다. 계약·의미 검사 오류(`errors`)는 판정이 앞의 것으로 정해져도 모두 센다.
연구 에이전트는 이 오류를 모델에게 돌려주고, 유지보수 실행은 오류가 있는 delta를 연구에 넘긴다.

원문 스냅샷은 delta 하나를 판정하는 동안 (출처, 원문 해시)마다 한 번만 읽는다.
"""

from __future__ import annotations

import copy
import json
from dataclasses import dataclass, field
from typing import Any

from checker.capabilities import Capabilities
from checker.normalize import squash
from checker.revision import BASIS_KO, RANK, SourceDate, source_date
from checker.store import SnapshotStore, SnapshotVersion
from patcher.contracts import contract_validator
from patcher.delta_apply import Escalate, changed_files
from patcher.delta_v2 import (
    CONTRACT,
    REGULATIONS_REF,
    candidate_regulation,
    is_group_delta,
    target_path,
    text_at,
)

APPROVABLE = "APPROVABLE"
STALE = "STALE"
CODE = "CODE"
INVALID = "INVALID"
BLOCKED = "BLOCKED"
UNSUPPORTED = "UNSUPPORTED"

CODE_REASON = (
    "실제 BE 대상에서는 CODE 경로(판정 엔진에 없는 규칙 유형)를 자동으로 만들지 않는다. "
    "사람 확인 필요"
)
# 근거 출처 문서의 업데이트 일자로 정했다는 상태(checker.revision의 근거)
SOURCE_DATE_STATUSES = tuple(RANK)


@dataclass
class Admission:
    """Delta v2 하나의 승인 판정."""

    delta: Any  # 시행일을 정한 delta(받은 delta의 사본)
    verdict: str  # APPROVABLE·STALE·CODE·INVALID·BLOCKED·UNSUPPORTED
    reasons: list[str] = field(default_factory=list)  # 승인 가능이 아닌 까닭
    notes: list[str] = field(default_factory=list)  # 시행일을 정한 기록
    errors: list[str] = field(default_factory=list)  # 계약·의미 검사 오류(판정과 관계없이 모두)
    # 기준 커밋 사본에 적용한 파일(None은 지운 파일). APPROVABLE·UNSUPPORTED일 때만 있다
    files: dict[str, bytes | None] = field(default_factory=dict)
    base: dict[str, bytes] = field(default_factory=dict, repr=False, compare=False)

    @property
    def approvable(self) -> bool:
        return self.verdict == APPROVABLE

    @property
    def unsupported(self) -> bool:
        """수정안은 있지만 capability 목록에 맞지 않아 검증 실패(FAILED)인가."""
        return self.verdict == UNSUPPORTED

    @property
    def delta_id(self) -> str:
        return str(self.delta.get("id") if isinstance(self.delta, dict) else None)


def admit(
    delta: Any,
    store: SnapshotStore,
    base: dict[str, bytes],
    *,
    commit: str,
    model_authored: bool = False,
) -> Admission:
    """Delta v2 하나를 기준 커밋(commit, 그 저장소 사본 base)에 올려도 되는지 판정한다.

    store는 점검기가 원문 스냅샷을 저장한 곳이다. 받은 delta는 바꾸지 않는다.
    model_authored면 delta에 적힌 시행일을 상태와 관계없이 근거로 다시 정한다.
    """
    delta = copy.deepcopy(delta)
    snapshots = _Snapshots(store)
    notes = _resolve_effective_date(delta, snapshots, force=model_authored)
    errors, blockers = _check(delta, snapshots)
    judged = Admission(delta, APPROVABLE, notes=notes, errors=errors, base=base)
    if not isinstance(delta, dict):
        return _with(judged, INVALID, [*errors, *blockers])
    if delta.get("basePolicyCommit") != commit:
        reason = (
            f"delta의 기준 커밋({delta.get('basePolicyCommit')})이 실행의 기준 커밋"
            f"({commit})과 다르다"
        )
        return _with(judged, STALE, [reason])
    capabilities = Capabilities.from_files(base)
    # 성분군 파일에는 규칙 유형이 없다(그 성분군을 쓰는 규정은 정책 적재 검증이 본다)
    if delta.get("op") == "ADD" and not is_group_delta(delta):
        after = ((delta.get("proposedChanges") or [{}])[0] or {}).get("after") or {}
        rule_type = after.get("ruleType") if isinstance(after, dict) else None
        if rule_type not in capabilities.rule_types:
            return _with(judged, CODE, [CODE_REASON, f"판정 엔진에 없는 ruleType {rule_type}"])
    if errors:
        return _with(judged, INVALID, [*errors, *blockers])
    if blockers:
        return _with(judged, BLOCKED, blockers)
    try:
        files = changed_files(delta, base)
    except Escalate as exc:
        return _with(judged, BLOCKED, [str(exc)])
    judged.files = files
    unsupported = _capability_errors(capabilities, files)
    if unsupported:
        return _with(judged, UNSUPPORTED, unsupported)
    return judged


def _with(judged: Admission, verdict: str, reasons: list[str]) -> Admission:
    judged.verdict = verdict
    judged.reasons = reasons
    return judged


class _Snapshots:
    """판정 하나 동안 (출처, 원문 해시)마다 원문 스냅샷을 한 번만 읽는다."""

    def __init__(self, store: SnapshotStore) -> None:
        self._store = store
        self._read: dict[tuple[str, str], SnapshotVersion | None] = {}

    def find_version(self, source_id, raw_sha256) -> SnapshotVersion | None:
        if not isinstance(source_id, str) or not isinstance(raw_sha256, str):
            return self._store.find_version(source_id, raw_sha256)
        key = (source_id, raw_sha256)
        if key not in self._read:
            self._read[key] = self._store.find_version(source_id, raw_sha256)
        return self._read[key]


# 계약·의미 검사 -------------------------------------------------------------------
def _check(delta, snapshots: _Snapshots) -> tuple[list[str], list[str]]:
    """(계약·의미 검사 오류, 승인 가능이 될 수 없는 이유)."""
    errors = _schema_errors(delta)
    if errors:
        return errors, ["계약에 맞지 않는다"]
    expected_ref = target_path(delta)
    ref_field = "beforeGroupRef" if is_group_delta(delta) else "beforeRuleRef"
    if delta[ref_field] not in (None, expected_ref):
        errors.append(f"{ref_field}: {expected_ref}이어야 한다")
    paths = [change["path"] for change in delta["proposedChanges"]]
    if len(paths) != len(set(paths)):
        errors.append("proposedChanges: 같은 경로를 두 번 바꾼다")
    if (delta["effectiveDateStatus"] == "UNKNOWN") != (delta["effectiveDate"] is None):
        errors.append("effectiveDate: 시행일 불명(UNKNOWN)일 때만 비운다")
    candidate = candidate_regulation(delta)
    if candidate is not None and candidate["effectiveFrom"] != delta["effectiveDate"]:
        errors.append(
            "proposedChanges/0/after/effectiveFrom: 후보 규정의 시행일은 delta의 시행일"
            f"({delta['effectiveDate']})과 같아야 한다"
        )
    found = _evidence_errors(delta["evidence"], snapshots)
    errors += found
    # 근거를 찾을 수 있어야 근거 출처 문서의 업데이트 일자를 다시 계산할 수 있다
    if delta["effectiveDateStatus"] in SOURCE_DATE_STATUSES and not found:
        errors += _source_date_errors(delta, snapshots)

    blockers = []
    if errors:
        blockers.append("의미 검사를 통과하지 못했다")
    if delta["unresolvedQuestions"]:
        blockers.append(f"미해결 질문 {len(delta['unresolvedQuestions'])}개")
    if delta["hypothetical"]:
        blockers.append("만든 규칙(가상)으로 된 변경")
    return errors, blockers


def _schema_errors(delta) -> list[str]:
    validator = contract_validator(CONTRACT)
    return [
        f"{'/'.join(map(str, e.absolute_path)) or '(root)'}: {e.message}"
        for e in sorted(validator.iter_errors(delta), key=lambda e: list(e.absolute_path))
    ]


def _evidence_errors(evidence: list[dict], snapshots: _Snapshots) -> list[str]:
    errors = []
    for index, item in enumerate(evidence):
        where = f"evidence/{index}"
        version = snapshots.find_version(item["sourceId"], item["snapshotSha256"])
        if version is None:
            errors.append(
                f"{where}: 원문 스냅샷 {item['sourceId']}@{item['snapshotSha256'][:12]}이 없다"
            )
            continue
        text = text_at(version, item["locator"])
        if text is None:
            errors.append(f"{where}: 원문 스냅샷에 위치 {item['locator']!r}가 없다")
        elif squash(item["excerpt"]) not in squash(text):
            errors.append(f"{where}: 발췌가 위치 {item['locator']!r}의 원문에 없다")
    return errors


# 시행일 ------------------------------------------------------------------------
def _effective_date_of(
    evidence: list[dict], snapshots: _Snapshots
) -> tuple[SourceDate, str] | None:
    """근거들의 업데이트 일자 중 가장 늦은 것과 그 사유. 근거의 원문 스냅샷이 하나도 없으면 None."""
    found: list[tuple[SourceDate, dict]] = []
    for item in evidence:
        version = snapshots.find_version(item.get("sourceId", ""), item.get("snapshotSha256", ""))
        dated = source_date(version) if version else None
        if dated is not None:
            found.append((dated, item))
    if not found:
        return None
    chosen, item = max(found, key=lambda pair: (pair[0].date, -RANK[pair[0].basis]))
    reason = (
        f"근거 출처 {item['sourceId']}(원문 스냅샷 {item['snapshotSha256'][:12]})의 "
        f"{BASIS_KO[chosen.basis]} {chosen.date}: {chosen.detail}"
    )
    label = "{} {}({})".format
    picked = label(item["sourceId"], chosen.date, BASIS_KO[chosen.basis])
    others = sorted({label(i["sourceId"], d.date, BASIS_KO[d.basis]) for d, i in found} - {picked})
    if others:
        reason += f". 다른 근거의 업데이트 일자: {', '.join(others)}. 가장 늦은 일자를 쓴다"
    return chosen, reason


def _resolve_effective_date(delta, snapshots: _Snapshots, *, force: bool) -> list[str]:
    """시행일을 근거 출처 문서의 업데이트 일자로 정한다(delta를 바꾼다). 바꾼 기록을 돌려준다.

    근거의 원문 스냅샷을 찾지 못하면 바꾸지 않는다(의미 검사가 근거 오류로 잡는다).
    """
    if not isinstance(delta, dict) or not isinstance(delta.get("evidence"), list):
        return []
    status = delta.get("effectiveDateStatus")
    if not force and status not in ("UNVERIFIED", "UNKNOWN"):
        return []
    evidence = [e for e in delta["evidence"] if isinstance(e, dict)]
    resolved = _effective_date_of(evidence, snapshots)
    if resolved is None:
        return []
    chosen, reason = resolved
    before = (status, delta.get("effectiveDate"))
    delta["effectiveDateStatus"] = chosen.basis
    delta["effectiveDate"] = chosen.date
    delta["effectiveDateReason"] = reason
    notes = []
    if before != (chosen.basis, chosen.date):
        was = f"{before[1]}({before[0]})" if before[1] else str(before[0])
        notes.append(f"시행일 {was}을 근거 출처 문서의 업데이트 일자 {chosen.date}로 정했다")
    candidate = candidate_regulation(delta)
    if candidate is not None and candidate.get("effectiveFrom") != chosen.date:
        was = candidate.get("effectiveFrom")
        candidate["effectiveFrom"] = chosen.date
        notes.append(f"후보 규정의 effectiveFrom {was}을 시행일 {chosen.date}로 맞췄다")
    return notes


def _source_date_errors(delta: dict, snapshots: _Snapshots) -> list[str]:
    """근거로 정했다는 시행일이 근거 출처 문서의 업데이트 일자와 같은지 본다."""
    errors = []
    if not delta.get("effectiveDateReason"):
        errors.append("effectiveDateReason: 근거로 정한 시행일에는 사유를 적는다")
    resolved = _effective_date_of(delta["evidence"], snapshots)
    expected = (resolved[0].basis, resolved[0].date) if resolved else None
    if expected != (delta["effectiveDateStatus"], delta["effectiveDate"]):
        errors.append(
            f"effectiveDate: 근거 출처 문서의 업데이트 일자는 "
            f"{expected[1] + '(' + expected[0] + ')' if expected else '없다'}이다"
        )
    return errors


# capability ---------------------------------------------------------------------
def _capability_errors(capabilities: Capabilities, files: dict[str, bytes | None]) -> list[str]:
    """바뀐 규정 파일이 기준 커밋의 capability 목록에 맞는지(규칙 유형, 적용 대상 유형, parameters).

    정책 적재 검증과 같은 조건을 샌드박스 없이 먼저 본다.
    """
    errors = []
    for path, content in sorted(files.items()):
        # 성분군 파일은 규칙 유형이 없다. 그 성분군을 쓰는 규정은 정책 적재 검증이 본다
        if content is None or not path.startswith(f"{REGULATIONS_REF}/"):
            continue
        document = json.loads(content)
        reasons = capabilities.support(
            str(document.get("ruleType")),
            target_type=str((document.get("target") or {}).get("type")),
            parameters=document.get("parameters"),
        )
        errors += [f"{path}: {reason}" for reason in reasons]
    return errors
