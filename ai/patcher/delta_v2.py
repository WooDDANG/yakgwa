"""점검 결과를 Canonical Regulation Delta v2로 바꾸고 검사한다(#287, 설계서 §8.4).

Delta v2의 계약은 BE Zod에서 생성한 `contracts/regulation/delta.schema.json`이다
(`urn:yakgwa:contract:regulation:delta`, ADR-0009). 여기서는 JSON Schema가 표현하지 못하는
검사를 더한다.

- 근거 발췌는 가리킨 원문 스냅샷(SHA-256)의 위치에서 찾아져야 한다. 원문 스냅샷은 변경
  점검기의 저장소(`checker.store.SnapshotStore`)에서 찾는다. 위치는 `line:<n>`·`line:<n>-<m>`
  (정규화한 본문 줄, 1부터)이나 `row:<key>`(표 행)이고, 발췌는 점검기의 인용 대조와 같이
  전각·공백·대소문자를 무시하고 비교한다.
- `beforeRuleRef`는 `data/policies/regulations/<jurisdiction>/<targetRuleId>.json`이어야 하고,
  UPDATE의 변경 경로는 겹치지 않아야 한다.
- 시행일을 사람이 확인하지 않았거나(`effectiveDateStatus`가 CONFIRMED가 아님), 미해결 질문이 있거나,
  만든 규칙(가상)이면 승인 가능이 될 수 없다(blockers).

변환은 점검 결과의 `changes`만 읽는다. 규칙 행의 rule_id `<규정 ID>:<성분>`
(checker.policy_source)으로 정책 원본의 규정 파일을 찾아, 같은 규정의 변경을 delta 하나로 묶는다.
규정 파일로 옮길 수 없는 변경은 사람 확인 필요(escalations)로 넘긴다.
정책 원본에 적용하는 일은 `patcher.delta_apply`가 한다(#288).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from checker.config import current_source_id
from checker.policy_source import CONDITION_OF
from checker.store import SnapshotStore, SnapshotVersion
from checker.triage import squash
from patcher.contracts import contract_validator

CONTRACT_VERSION = "2.0.0"
CONTRACT = "regulation:delta"
REGULATIONS_REF = "data/policies/regulations"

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


def check_delta(delta, store: SnapshotStore) -> DeltaCheck:
    """Delta v2 하나를 계약과 의미 검사로 검사하고 승인 가능 여부를 정한다."""
    result = DeltaCheck(errors=schema_errors(delta))
    if result.errors:
        result.blockers.append("계약에 맞지 않는다")
        return result
    expected_ref = f"{REGULATIONS_REF}/{delta['jurisdiction']}/{delta['targetRuleId']}.json"
    if delta["beforeRuleRef"] not in (None, expected_ref):
        result.errors.append(f"beforeRuleRef: {expected_ref}이어야 한다")
    paths = [change["path"] for change in delta["proposedChanges"]]
    if len(paths) != len(set(paths)):
        result.errors.append("proposedChanges: 같은 경로를 두 번 바꾼다")
    if (delta["effectiveDateStatus"] == "UNKNOWN") != (delta["effectiveDate"] is None):
        result.errors.append("effectiveDate: 시행일 불명(UNKNOWN)일 때만 비운다")
    result.errors += evidence_errors(delta["evidence"], store)

    if result.errors:
        result.blockers.append("의미 검사를 통과하지 못했다")
    if delta["effectiveDateStatus"] != "CONFIRMED":
        status = "불명" if delta["effectiveDateStatus"] == "UNKNOWN" else "확인되지 않음"
        result.blockers.append(f"시행일 {status}")
    if delta["unresolvedQuestions"]:
        result.blockers.append(f"미해결 질문 {len(delta['unresolvedQuestions'])}개")
    if delta["hypothetical"]:
        result.blockers.append("만든 규칙(가상)으로 된 변경")
    return result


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

    def common(self, change: dict, jurisdiction: str, rule_id: str) -> dict:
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
            "targetRuleId": rule_id,
            "basePolicyCommit": self.base_commit,
            "evidence": [],
            # 점검 결과의 시행일은 모델이나 표에서 옮긴 값이라
            # 사람이 확인하기 전에는 CONFIRMED가 아니다.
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
        shared = target.get("type") != "INGREDIENTS" or "ingredientGroup" in target
        shared = shared or len(target.get("ingredients", [])) > 1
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
        if not rule.get("effective_from"):
            raise _Unconvertible("시행일이 없어 완전한 후보 규정을 만들 수 없다")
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
            "effectiveFrom": rule["effective_from"],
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

    def run(self, report: dict) -> Conversion:
        result = Conversion()
        by_regulation: dict[str, dict] = {}
        for index, change in enumerate(report.get("changes", [])):
            op = change.get("op")
            rule_id = change.get("rule_id") or (change.get("rule") or {}).get("rule_id")
            try:
                if op == "REMOVE":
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
                elif op == "ADD":
                    delta = self.add(change, evidence)
                    result.deltas.append(delta)
                else:
                    raise _Unconvertible(f"알 수 없는 op {op!r}")
                if evidence not in delta["evidence"]:
                    delta["evidence"].append(evidence)
            except _Unconvertible as exc:
                result.escalations.append(Escalation(index, rule_id, str(exc)))
        for delta in result.deltas:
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
