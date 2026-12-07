"""점검 결과를 Canonical Regulation Delta v2로 바꾸고 검사한다(#287, 설계서 §8.4).

Delta v2의 계약은 BE Zod에서 생성한 `contracts/regulation/delta.schema.json`이다
(`urn:yakgwa:contract:regulation:delta`, ADR-0009). 여기서는 JSON Schema가 표현하지 못하는
검사를 더한다.

- 근거 발췌는 가리킨 원문 스냅샷(SHA-256)의 위치에서 찾아져야 한다. 원문 스냅샷은 변경
  점검기의 저장소(`checker.store.SnapshotStore`)에서 찾는다. 위치는 `line:<n>`·`line:<n>-<m>`
  (정규화한 본문 줄, 1부터)이나 `row:<key>`(표 행)이고, 발췌는 점검기의 인용 대조와 같이
  전각·공백·대소문자를 무시하고 비교한다.
- `beforeRuleRef`는 `data/policies/regulations/<jurisdiction>/<targetRuleId>.json`이어야 하고,
  성분군 변경(`targetKind` `INGREDIENT_GROUP`, #326)의 `beforeGroupRef`는
  `data/policies/ingredient-groups/<targetGroupId>.json`이어야 한다. UPDATE의 변경 경로는 겹치지
  않아야 한다.
- 시행일은 근거 출처 문서의 업데이트 일자로 정한다(#325, ADR-0012, `resolve_effective_date`).
  근거마다 원문 일자 → 문서 메타데이터 → 수집 시점 순으로 처음 있는 일자를 찾고
  (`checker.revision.source_date`), 근거가 여럿이면 가장 늦은 일자를 쓴다. 고른 근거는
  `effectiveDateStatus`(`SOURCE_TEXT_DATE`·`SOURCE_METADATA_DATE`·`SNAPSHOT_COLLECTED_DATE`)와
  `effectiveDateReason`에 남는다. 그런 상태로 적은 시행일은 다시 계산한 값과 같아야 한다.
  새 규정(ADD)의 후보 규정 `effectiveFrom`은 delta의 시행일과 같아야 한다(#326). 시행일을 정하면
  후보 규정의 `effectiveFrom`도 같은 일자로 맞춘다. 성분군 파일에는 시행일이 없다.
- 미해결 질문이 있거나 만든 규칙(가상)이면 승인 가능이 될 수 없다(blockers). 시행일은 승인을 막지
  않는다.

변환은 점검 결과의 `changes`만 읽는다. 규칙 행의 rule_id `<규정 ID>:<성분>`
(checker.policy_source)으로 정책 원본의 규정 파일을 찾아, 같은 규정의 변경을 delta 하나로 묶는다.
공식 표에 새로 생긴 행의 성분이 같은 출처를 근거로 하는 성분군 규정(대상이 성분군이고 규칙
유형이 같은 규정)에 해당하면, 새 규정 대신 그 성분군 파일에 구성원을 더하는 delta를 만든다(#326).
규정 파일이나 성분군 파일로 옮길 수 없는 변경은 사람 확인 필요(escalations)로 넘긴다. 표에서 행이
사라진 것만으로는 규정을 지우지도, 성분군에서 구성원을 빼지도 않는다.
정책 원본에 적용하는 일은 `patcher.delta_apply`가 한다(#288).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from checker.config import current_source_id
from checker.normalize import squash
from checker.policy_source import CONDITION_OF
from checker.revision import BASIS_KO, RANK, SourceDate, source_date
from checker.store import SnapshotStore, SnapshotVersion
from patcher.contracts import contract_validator

CONTRACT_VERSION = "2.0.0"
CONTRACT = "regulation:delta"
REGULATIONS_REF = "data/policies/regulations"
INGREDIENT_GROUPS_REF = "data/policies/ingredient-groups"
INGREDIENT_GROUP = "INGREDIENT_GROUP"  # 성분군 파일을 바꾸는 delta의 targetKind

RULE_TYPE_OF = {condition: rule_type for rule_type, condition in CONDITION_OF.items()}
LIMIT_TYPES = ("days_supply_limit", "concentration_limit", "quantity_limit")
EXCEED_STATUSES = ("PROHIBITED", "APPROVAL_REQUIRED")
# 점검 결과의 규칙 행 필드 → 규칙 유형별 규정 파일 위치(JSON Pointer)
POINTER_OF = {
    "value": {
        "days_supply_limit": "/parameters/maxDays",
        "concentration_limit": "/parameters/maximum",
        "quantity_limit": "/parameters/maximum",
    },
    "unit": {"quantity_limit": "/parameters/unit"},
    "verdict_if_triggered": {rule_type: "/parameters/onExceed" for rule_type in LIMIT_TYPES},
}
# 공식 출처(BE 출처 ID) → 규제 영역(설계서 §1.2). 마약단속부(NCD) 자료는 특별 통제 성분 규제다.
# 팀 확인이 필요한 매핑이다.
REGULATORY_AREA_OF = {
    "mhlw-personal-import": "PHARMACEUTICAL",
    "mhlw-personal-import-ja": "PHARMACEUTICAL",
    "ncd-application": "CONTROLLED_SUBSTANCE",
    "ncd-application-ja": "CONTROLLED_SUBSTANCE",
    "ncd-controlled-list": "CONTROLLED_SUBSTANCE",
    "ncd-psychotropics-list": "CONTROLLED_SUBSTANCE",
}
MAX_LOCATOR_LINES = 5
_LINE = re.compile(r"^line:(\d+)(?:-(\d+))?$")


# 검사 ---------------------------------------------------------------------------
@dataclass
class DeltaCheck:
    errors: list[str] = field(default_factory=list)  # 계약 위반: 하나라도 있으면 무효
    blockers: list[str] = field(default_factory=list)  # 승인 가능이 될 수 없는 이유

    @property
    def valid(self) -> bool:
        return not self.errors

    @property
    def approvable(self) -> bool:
        return not self.errors and not self.blockers


def is_group_delta(delta: dict) -> bool:
    """성분군 파일을 바꾸는 delta인가(targetKind가 없으면 규정 파일이다)."""
    return delta.get("targetKind") == INGREDIENT_GROUP


def target_path(delta: dict) -> str:
    """delta가 바꾸는 정책 원본 파일의 저장소 기준 경로."""
    if is_group_delta(delta):
        return f"{INGREDIENT_GROUPS_REF}/{delta['targetGroupId']}.json"
    return f"{REGULATIONS_REF}/{delta['jurisdiction']}/{delta['targetRuleId']}.json"


def schema_errors(delta) -> list[str]:
    validator = contract_validator(CONTRACT)
    return [
        f"{'/'.join(map(str, e.absolute_path)) or '(root)'}: {e.message}"
        for e in sorted(validator.iter_errors(delta), key=lambda e: list(e.absolute_path))
    ]


def text_at(version: SnapshotVersion, locator: str) -> str | None:
    """원문 스냅샷의 위치에 있는 글. 위치를 읽을 수 없거나 범위 밖이면 None."""
    if locator.startswith("row:"):
        key = locator.removeprefix("row:")
        rows = [row for row in version.rows or [] if row.get("key") == key]
        return "\n".join(str(row.get("text", "")) for row in rows) if rows else None
    match = _LINE.match(locator)
    if not match:
        return None
    start = int(match[1])
    end = int(match[2] or start)
    if not 1 <= start <= end <= len(version.lines):
        return None
    return "\n".join(version.lines[start - 1 : end])


def locate(version: SnapshotVersion, excerpt: str) -> str | None:
    """발췌가 들어 있는 가장 좁은 위치(표 행을 먼저 본다)."""
    quote = squash(excerpt)
    if not quote:
        return None
    for row in version.rows or []:
        if row.get("key") and quote in squash(str(row.get("text", ""))):
            return f"row:{row['key']}"
    for size in range(1, MAX_LOCATOR_LINES + 1):
        for start in range(len(version.lines) - size + 1):
            if quote in squash("\n".join(version.lines[start : start + size])):
                end = start + size
                return f"line:{start + 1}" if size == 1 else f"line:{start + 1}-{end}"
    return None


def evidence_errors(evidence: list[dict], store: SnapshotStore) -> list[str]:
    errors = []
    for index, item in enumerate(evidence):
        where = f"evidence/{index}"
        version = store.find_version(item["sourceId"], item["snapshotSha256"])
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
# 근거 출처 문서의 업데이트 일자로 정했다는 상태(checker.revision의 근거)
SOURCE_DATE_STATUSES = tuple(RANK)


def effective_date_of(evidence: list[dict], store: SnapshotStore) -> tuple[SourceDate, str] | None:
    """근거들의 업데이트 일자 중 가장 늦은 것과 그 사유. 근거의 원문 스냅샷이 하나도 없으면 None."""
    found: list[tuple[SourceDate, dict]] = []
    for item in evidence:
        version = store.find_version(item.get("sourceId", ""), item.get("snapshotSha256", ""))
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


def candidate_regulation(delta: dict) -> dict | None:
    """새 규정(ADD) delta의 후보 규정. 성분군 delta나 다른 op면 None."""
    if delta.get("op") != "ADD" or is_group_delta(delta):
        return None
    changes = delta.get("proposedChanges")
    if not isinstance(changes, list) or not changes or not isinstance(changes[0], dict):
        return None
    after = changes[0].get("after")
    return after if isinstance(after, dict) else None


def resolve_effective_date(delta: dict, store: SnapshotStore, *, force: bool = False) -> list[str]:
    """시행일을 근거 출처 문서의 업데이트 일자로 정한다(delta를 바꾼다). 바꾼 기록을 돌려준다.

    사람이 확인한 시행일(CONFIRMED)과 이미 근거로 정한 시행일은 그대로 두고, 시행일이 확인되지
    않았거나(UNVERIFIED) 불명(UNKNOWN)이면 덮어쓴다. force면(모델이 적은 시행일) 상태와 관계없이
    덮어쓴다. 근거의 원문 스냅샷을 찾지 못하면 바꾸지 않는다(의미 검사가 근거 오류로 잡는다).
    """
    if not isinstance(delta, dict) or not isinstance(delta.get("evidence"), list):
        return []
    status = delta.get("effectiveDateStatus")
    if not force and status not in ("UNVERIFIED", "UNKNOWN"):
        return []
    evidence = [e for e in delta["evidence"] if isinstance(e, dict)]
    resolved = effective_date_of(evidence, store)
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


def check_delta(delta, store: SnapshotStore) -> DeltaCheck:
    """Delta v2 하나를 계약과 의미 검사로 검사하고 승인 가능 여부를 정한다."""
    result = DeltaCheck(errors=schema_errors(delta))
    if result.errors:
        result.blockers.append("계약에 맞지 않는다")
        return result
    expected_ref = target_path(delta)
    ref_field = "beforeGroupRef" if is_group_delta(delta) else "beforeRuleRef"
    if delta[ref_field] not in (None, expected_ref):
        result.errors.append(f"{ref_field}: {expected_ref}이어야 한다")
    paths = [change["path"] for change in delta["proposedChanges"]]
    if len(paths) != len(set(paths)):
        result.errors.append("proposedChanges: 같은 경로를 두 번 바꾼다")
    if (delta["effectiveDateStatus"] == "UNKNOWN") != (delta["effectiveDate"] is None):
        result.errors.append("effectiveDate: 시행일 불명(UNKNOWN)일 때만 비운다")
    candidate = candidate_regulation(delta)
    if candidate is not None and candidate["effectiveFrom"] != delta["effectiveDate"]:
        result.errors.append(
            "proposedChanges/0/after/effectiveFrom: 후보 규정의 시행일은 delta의 시행일"
            f"({delta['effectiveDate']})과 같아야 한다"
        )
    found = evidence_errors(delta["evidence"], store)
    result.errors += found
    # 근거를 찾을 수 있어야 근거 출처 문서의 업데이트 일자를 다시 계산할 수 있다
    if delta["effectiveDateStatus"] in SOURCE_DATE_STATUSES and not found:
        result.errors += _source_date_errors(delta, store)

    if result.errors:
        result.blockers.append("의미 검사를 통과하지 못했다")
    if delta["unresolvedQuestions"]:
        result.blockers.append(f"미해결 질문 {len(delta['unresolvedQuestions'])}개")
    if delta["hypothetical"]:
        result.blockers.append("만든 규칙(가상)으로 된 변경")
    return result


def _source_date_errors(delta: dict, store: SnapshotStore) -> list[str]:
    """근거로 정했다는 시행일이 근거 출처 문서의 업데이트 일자와 같은지 본다."""
    errors = []
    if not delta.get("effectiveDateReason"):
        errors.append("effectiveDateReason: 근거로 정한 시행일에는 사유를 적는다")
    resolved = effective_date_of(delta["evidence"], store)
    expected = (resolved[0].basis, resolved[0].date) if resolved else None
    if expected != (delta["effectiveDateStatus"], delta["effectiveDate"]):
        errors.append(
            f"effectiveDate: 근거 출처 문서의 업데이트 일자는 "
            f"{expected[1] + '(' + expected[0] + ')' if expected else '없다'}이다"
        )
    return errors


# 변환 ---------------------------------------------------------------------------
@dataclass
class Escalation:
    change: int  # 점검 결과 changes의 순번
    rule_id: str | None
    reason: str


@dataclass
class Conversion:
    deltas: list[dict] = field(default_factory=list)
    checks: dict[str, DeltaCheck] = field(default_factory=dict)  # delta id → 검사 결과
    escalations: list[Escalation] = field(default_factory=list)


class _Unconvertible(Exception):
    pass


def _number_text(value) -> str:
    return str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)


def _like(before, after):
    """규정 파일의 표기를 따른다(십진수 문자열 "4000"이면 새 값도 문자열로)."""
    if isinstance(before, str) and isinstance(after, (int, float)) and not isinstance(after, bool):
        return _number_text(after)
    return after


def _pointer_get(document: dict, pointer: str):
    node = document
    for part in pointer.split("/")[1:]:
        key = part.replace("~1", "/").replace("~0", "~")
        if not isinstance(node, dict) or key not in node:
            return None
        node = node[key]
    return node


class _Converter:
    def __init__(self, policy_root: Path, store: SnapshotStore, base_commit: str, hypothetical):
        self.policy_root = policy_root
        self.store = store
        self.base_commit = base_commit
        self.hypothetical = hypothetical
        self.regulations = {
            file.stem: (file.parent.name, file)
            for file in sorted((policy_root / "regulations").glob("*/*.json"))
        }
        self.documents: dict[str, dict] = {}
        # 규정이 근거로 쓸 수 있는 출처: 원문 스냅샷이 있는 BE 출처 레코드(ADR-0011)
        self.approved_sources = {
            file.stem
            for file in sorted((policy_root / "sources").glob("*.json"))
            if json.loads(file.read_text(encoding="utf-8")).get("snapshot")
        }

    def evidence(self, change: dict) -> dict:
        source_id, quote = change.get("source_id"), change.get("source_quote")
        if not source_id or not quote:
            raise _Unconvertible("출처나 원문 인용이 없다")
        source_id = current_source_id(source_id)
        state, _ = self.store.load(source_id)
        if state is None or not state.raw_sha256:
            raise _Unconvertible(f"공식 출처 {source_id}의 원문 스냅샷이 없다")
        version = self.store.find_version(source_id, state.raw_sha256)
        locator = locate(version, quote) if version else None
        if locator is None:
            raise _Unconvertible(f"인용을 원문 스냅샷({source_id})에서 찾지 못했다")
        return {
            "sourceId": source_id,
            "snapshotSha256": state.raw_sha256,
            "locator": locator,
            "excerpt": quote,
        }

    def regulation(self, regulation_id: str) -> dict:
        if regulation_id not in self.documents:
            file = self.regulations[regulation_id][1]
            self.documents[regulation_id] = json.loads(file.read_text(encoding="utf-8"))
        return self.documents[regulation_id]

    def group_of(self, regulation_id: str) -> str | None:
        """규정의 대상이 성분군이면 그 성분군 ID."""
        if regulation_id not in self.regulations:
            return None
        group = self.regulation(regulation_id).get("target", {}).get("ingredientGroup")
        return group if isinstance(group, str) else None

    def group_regulation(self, change: dict) -> str | None:
        """표의 새 행(ADD)이 들어갈 성분군 규정. 없으면 None(새 규정을 만든다).

        공식 표의 행(`row:` 근거)에서 나온 새 성분만 성분군에 넣는다. 안내문 본문에서 나온 새 규칙은
        새 규정으로 만든다.

        같은 나라·방향·규칙 유형이고, 대상이 성분군이며, 변경의 공식 출처를 근거로 하는 규정이다.
        기준 값이 있는 규칙 유형은 성분마다 값이 다를 수 있으므로 성분군에 넣지 않는다.
        """
        rule = change.get("rule") or {}
        rule_type = RULE_TYPE_OF.get(rule.get("condition_type"))
        if rule_type is None or rule_type in LIMIT_TYPES:
            return None
        source_id = current_source_id(change.get("source_id") or "")
        found = []
        for regulation_id, (country, _) in self.regulations.items():
            if country != rule.get("country") or self.group_of(regulation_id) is None:
                continue
            document = self.regulation(regulation_id)
            cited = {e.get("sourceId") for e in document.get("evidence", [])}
            if (
                document.get("ruleType") == rule_type
                and document.get("direction") == (rule.get("direction") or "IMPORT")
                and source_id in cited
            ):
                found.append(regulation_id)
        if len(found) > 1:
            raise _Unconvertible(
                f"새 성분이 들어갈 성분군 규정이 여럿이다({', '.join(found)}). "
                "어느 성분군인지 확인한다"
            )
        return found[0] if found else None

    def common(self, change: dict, jurisdiction: str, rule_id: str | None = None) -> dict:
        questions = []
        area = REGULATORY_AREA_OF.get(current_source_id(change.get("source_id") or ""))
        if area is None:
            area = "PHARMACEUTICAL"
            questions.append(f"공식 출처 {change.get('source_id')}의 규제 영역을 확인한다")
        effective = change.get("effective_from") or (change.get("rule") or {}).get("effective_from")
        return {
            "contractVersion": CONTRACT_VERSION,
            "jurisdiction": jurisdiction,
            "regulatoryArea": area,
            **({"targetRuleId": rule_id} if rule_id is not None else {}),
            "basePolicyCommit": self.base_commit,
            "evidence": [],
            # 점검 결과의 시행일은 모델이나 표에서 옮긴 값이라 확인되지 않은 값이다.
            # 근거를 모은 뒤 근거 출처 문서의 업데이트 일자로 덮어쓴다(run).
            "effectiveDateStatus": "UNVERIFIED" if effective else "UNKNOWN",
            "effectiveDate": effective or None,
            "unresolvedQuestions": questions,
            "hypothetical": self.hypothetical,
        }

    def update(self, change: dict, draft: dict | None) -> dict:
        regulation_id, _, ingredient = str(change.get("rule_id") or "").partition(":")
        if regulation_id not in self.regulations:
            raise _Unconvertible(f"정책 원본에 규정 {regulation_id!r}가 없다")
        country, file = self.regulations[regulation_id]
        regulation = json.loads(file.read_text(encoding="utf-8"))
        rule_type = regulation["ruleType"]
        name = change.get("field")
        pointer = POINTER_OF.get(name, {}).get(rule_type)
        if pointer is None:
            raise _Unconvertible(f"{rule_type} 규정의 {name}은 규정 파일 값 하나로 옮길 수 없다")
        new = change.get("new")
        if name == "verdict_if_triggered" and new not in EXCEED_STATUSES:
            raise _Unconvertible(f"{rule_type} 규정의 판정을 {new!r}로 바꿀 수 없다")
        before = _pointer_get(regulation, pointer)
        after = _like(before, new)
        delta = draft or {
            "id": f"UPDATE-{regulation_id}",
            "op": "UPDATE",
            **self.common(change, country, regulation_id),
            "beforeRuleRef": f"{REGULATIONS_REF}/{country}/{regulation_id}.json",
            "proposedChanges": [],
        }
        same = [c for c in delta["proposedChanges"] if c["path"] == pointer]
        if same and same[0]["after"] != after:
            raise _Unconvertible(f"규정 {regulation_id}의 {pointer}에 다른 새 값이 함께 제안됐다")
        if not same:
            delta["proposedChanges"].append({"path": pointer, "before": before, "after": after})
        questions = delta["unresolvedQuestions"]
        old = change.get("old")
        if old is not None and str(old) != _number_text(before):
            questions.append(
                f"점검 결과의 이전 값({old})이 규정 파일의 {pointer} 값({before})과 다르다"
            )
        target = regulation["target"]
        # 성분이 아닌 대상(ALL·MEDICATION_CLASS·DESTINATION_CLASS)의 규칙 행은 성분 `*` 하나라
        # 그 행의 변경이 곧 규정 전체의 변경이다(checker.policy_source)
        whole = target.get("type") != "INGREDIENTS" and ingredient == "*"
        shared = target.get("type") != "INGREDIENTS" or "ingredientGroup" in target
        shared = not whole and (shared or len(target.get("ingredients", [])) > 1)
        if shared:
            question = (
                f"규정 {regulation_id}는 {ingredient or '여러'} 성분 밖에도 적용된다. "
                "규정 전체를 바꿀지, 이 성분만 새 규정으로 나눌지 확인한다"
            )
            if question not in questions:
                questions.append(question)
        if delta["effectiveDate"] is None and change.get("effective_from"):
            delta["effectiveDate"] = change["effective_from"]
            delta["effectiveDateStatus"] = "UNVERIFIED"
        return delta

    def add(self, change: dict, evidence: dict) -> dict:
        rule = change.get("rule") or {}
        rule_type = RULE_TYPE_OF.get(rule.get("condition_type"))
        regulation_id = str(rule.get("rule_id") or "").lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", regulation_id):
            raise _Unconvertible(f"규정 ID로 쓸 수 없는 rule_id {rule.get('rule_id')!r}")
        if regulation_id in self.regulations:
            raise _Unconvertible(f"규정 {regulation_id}가 이미 있다")
        if rule_type not in ("prohibited", "approval_required", *LIMIT_TYPES):
            raise _Unconvertible(f"조건 {rule.get('condition_type')!r}로 규정을 만들 수 없다")
        if rule_type == "days_supply_limit":
            raise _Unconvertible(
                "며칠분 기준의 1일 복용량 기준(doseSource)을 점검 결과에서 알 수 없다"
            )
        policy_source = current_source_id(change.get("source_id") or "")
        if policy_source not in self.approved_sources:
            raise _Unconvertible(
                f"공식 출처 {policy_source}는 원문 스냅샷이 있는 정책 원본 출처가 아니다"
            )
        parameters: dict = {}
        if rule_type in LIMIT_TYPES:
            verdict = rule.get("verdict_if_triggered")
            if verdict not in EXCEED_STATUSES or rule.get("value") is None:
                raise _Unconvertible("기준 값이나 초과 시 판정을 알 수 없다")
            parameters = {"maximum": rule["value"], "onExceed": verdict}
            if rule_type == "quantity_limit":
                if not rule.get("unit"):
                    raise _Unconvertible("수량 기준의 단위를 알 수 없다")
                parameters = {
                    "maximum": _number_text(rule["value"]),
                    "unit": rule["unit"],
                    "onExceed": verdict,
                }
        candidate = {
            "direction": rule.get("direction") or "IMPORT",
            # 근거 출처 문서의 업데이트 일자로 시행일을 정할 때 같은 일자로 바꾼다(run)
            "effectiveFrom": rule.get("effective_from"),
            "effectiveTo": None,
            "target": {"type": "INGREDIENTS", "ingredients": [rule.get("ingredient_inn")]},
            "ruleType": rule_type,
            "parameters": parameters,
            "evidence": [{"sourceId": policy_source, "locator": evidence["locator"]}],
        }
        delta = {
            "id": f"ADD-{regulation_id}",
            "op": "ADD",
            **self.common(change, rule.get("country") or "", regulation_id),
            "beforeRuleRef": None,
            "proposedChanges": [{"path": "", "before": None, "after": candidate}],
        }
        if change.get("note"):
            delta["unresolvedQuestions"].append(change["note"])
        return delta

    def add_member(self, change: dict, regulation_id: str, draft: dict | None) -> dict:
        """성분군 규정의 성분군 파일에 표의 새 성분을 더한다(#326)."""
        group = self.group_of(regulation_id)
        file = self.policy_root / "ingredient-groups" / f"{group}.json"
        if not file.is_file():
            raise _Unconvertible(f"정책 원본에 성분군 파일 {group}.json이 없다")
        members = json.loads(file.read_text(encoding="utf-8"))["ingredients"]
        rule = change.get("rule") or {}
        ingredient = rule.get("ingredient_inn")
        if not ingredient:
            raise _Unconvertible("새 성분의 이름이 없다")
        if ingredient in members:
            raise _Unconvertible(f"성분 {ingredient}는 이미 성분군 {group}의 구성원이다")
        delta = draft or {
            "id": f"UPDATE-GROUP-{group}",
            "targetKind": INGREDIENT_GROUP,
            "op": "UPDATE",
            **self.common(change, self.regulations[regulation_id][0]),
            "targetGroupId": group,
            "beforeGroupRef": f"{INGREDIENT_GROUPS_REF}/{group}.json",
            "proposedChanges": [{"path": "/ingredients", "before": members, "after": [*members]}],
        }
        after = delta["proposedChanges"][0]["after"]
        if ingredient not in after:
            after.append(ingredient)
        questions = delta["unresolvedQuestions"]
        users = sorted(r for r in self.regulations if self.group_of(r) == group)
        if len(users) > 1:
            question = (
                f"성분군 {group}은 규정 {', '.join(users)}가 함께 쓴다. "
                "새 성분을 이 규정 모두에 적용할지 확인한다"
            )
            if question not in questions:
                questions.append(question)
        if change.get("note") and change["note"] not in questions:
            questions.append(change["note"])
        return delta

    def run(self, report: dict) -> Conversion:
        result = Conversion()
        by_regulation: dict[str, dict] = {}
        by_group: dict[str, dict] = {}
        added: dict[str, tuple[int, str | None]] = {}  # 새 규정 delta id → (변경 순번, rule_id)
        for index, change in enumerate(report.get("changes", [])):
            op = change.get("op")
            rule_id = change.get("rule_id") or (change.get("rule") or {}).get("rule_id")
            try:
                if op == "REMOVE":
                    regulation_id, _, ingredient = str(rule_id).partition(":")
                    group = self.group_of(regulation_id)
                    if group is not None:
                        raise _Unconvertible(
                            f"성분군 {group}에서 {ingredient}를 뺄 폐지·대체 근거가 없다"
                            "(표에서 행이 사라진 것만으로는 성분군에서 빼지 않는다)"
                        )
                    raise _Unconvertible(
                        "폐지·대체 근거가 없다"
                        "(원문에서 글이나 행이 사라진 것만으로는 폐지로 보지 않는다)"
                    )
                evidence = self.evidence(change)
                if op == "UPDATE":
                    key = str(rule_id).partition(":")[0]
                    delta = self.update(change, by_regulation.get(key))
                    if key not in by_regulation:
                        by_regulation[key] = delta
                        result.deltas.append(delta)
                elif (
                    op == "ADD"
                    and evidence["locator"].startswith("row:")
                    and (regulation_id := self.group_regulation(change))
                ):
                    group = self.group_of(regulation_id)
                    delta = self.add_member(change, regulation_id, by_group.get(group))
                    if group not in by_group:
                        by_group[group] = delta
                        result.deltas.append(delta)
                elif op == "ADD":
                    delta = self.add(change, evidence)
                    added[delta["id"]] = (index, rule_id)
                    result.deltas.append(delta)
                else:
                    raise _Unconvertible(f"알 수 없는 op {op!r}")
                if evidence not in delta["evidence"]:
                    delta["evidence"].append(evidence)
            except _Unconvertible as exc:
                result.escalations.append(Escalation(index, rule_id, str(exc)))
        for delta in list(result.deltas):
            resolve_effective_date(delta, self.store)
            candidate = candidate_regulation(delta)
            if candidate is not None and candidate.get("effectiveFrom") is None:
                # 시행일을 근거로도 점검 결과로도 정하지 못하면 완전한 후보 규정이 아니다
                result.deltas.remove(delta)
                index, rule_id = added[delta["id"]]
                result.escalations.append(
                    Escalation(index, rule_id, "시행일이 없어 완전한 후보 규정을 만들 수 없다")
                )
                continue
            result.checks[delta["id"]] = check_delta(delta, self.store)
        return result


def deltas_from_check_result(
    report: dict,
    *,
    policy_root: Path,
    store: SnapshotStore,
    base_commit: str,
    hypothetical: bool = False,
) -> Conversion:
    """점검 결과의 changes를 Delta v2 목록으로 바꾸고 하나씩 검사한다.

    policy_root는 기준 커밋의 정책 원본(data/policies/),
    store는 점검기가 원문 스냅샷을 저장한 곳이다.
    """
    return _Converter(policy_root, store, base_commit, hypothetical).run(report)
