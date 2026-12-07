"""점검 결과를 Canonical Regulation Delta v2로 바꾼다(#287, 설계서 §8.4).

Delta v2의 계약은 BE Zod에서 생성한 `contracts/regulation/delta.schema.json`이다
(`urn:yakgwa:contract:regulation:delta`, ADR-0009). Delta v2를 기준 커밋에 올려도 되는지(시행일
확정, 계약·의미 검사, 기준 커밋과 capability 판단)는 승인 판정 `patcher.admission.admit`이 정한다.
여기에는 delta 대상 파일의 경로 규칙과 점검 결과 변환기가 있다.

- `beforeRuleRef`는 `data/policies/regulations/<jurisdiction>/<targetRuleId>.json`이고, 성분군
  변경(`targetKind` `INGREDIENT_GROUP`, #326)의 `beforeGroupRef`는
  `data/policies/ingredient-groups/<targetGroupId>.json`이다(`target_path`).
- 근거 위치는 `line:<n>`·`line:<n>-<m>`(정규화한 본문 줄, 1부터)이나 `row:<key>`(표 행)이고,
  발췌는 점검기의 인용 대조와 같이 전각·공백·대소문자를 무시하고 찾는다(`locate`).

변환은 점검 결과의 `changes`만 읽는다. 규칙 행의 rule_id `<규정 ID>:<성분>`
(checker.policy_source)으로 기준 커밋 정책 원본의 규정 파일을 찾아, 같은 규정의 변경을 delta 하나로
묶는다. 공식 표에 새로 생긴 행의 성분이 같은 출처를 근거로 하는 성분군 규정(대상이 성분군이고 규칙
유형이 같은 규정)에 해당하면, 새 규정 대신 그 성분군 파일에 구성원을 더하는 delta를 만든다(#326).
규정 파일이나 성분군 파일로 옮길 수 없는 변경은 사람 확인 필요(escalations)로 넘긴다. 표에서 행이
사라진 것만으로는 규정을 지우지도, 성분군에서 구성원을 빼지도 않는다. 만든 delta는 하나씩 승인
판정을 받고, 시행일을 정하지 못한 새 규정(ADD)은 사람 확인 필요로 넘긴다.

출처는 출처 directory(`checker.source_directory`)로 찾는다(#339·#340). 점검 결과의 예전 점검기 출처
ID는 여기서 지금 ID로 바꾼다. delta의 규제 영역은 근거 출처의 영역(규제 지식 레지스트리의
`areas`)이다. 영역이 둘 이상인 출처(예: `mhlw-personal-import`)는 바꾸는 규정이 근거로 쓰는 출처들의
영역이 모두 겹치는 하나로 고른다. 바꾸는 규정은 UPDATE면 그 규정, 성분군 구성원 추가면 그 성분군을
쓰는 규정들, 새 규정(ADD)이면 같은 나라·규칙 유형이고 같은 출처를 근거로 하는 기존 규정들이다.
하나로 고를 수 없거나 영역을 모르는 출처면 미해결 질문을 더해 사람 확인 필요로 넘긴다.
정책 원본에 적용하는 일은 `patcher.delta_apply`가 한다(#288).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from checker.normalize import squash
from checker.policy_source import CONDITION_OF
from checker.source_directory import SourceDirectory, default_directory
from checker.store import SnapshotStore, SnapshotVersion
from patcher.target import DATA_DIR

if TYPE_CHECKING:
    from patcher.admission import Admission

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
MAX_LOCATOR_LINES = 5
_LINE = re.compile(r"^line:(\d+)(?:-(\d+))?$")
_REGULATION_FILE = re.compile(rf"^{REGULATIONS_REF}/([^/]+)/([^/]+)\.json$")


# 경로 ---------------------------------------------------------------------------
def is_group_delta(delta: dict) -> bool:
    """성분군 파일을 바꾸는 delta인가(targetKind가 없으면 규정 파일이다)."""
    return delta.get("targetKind") == INGREDIENT_GROUP


def target_path(delta: dict) -> str:
    """delta가 바꾸는 정책 원본 파일의 저장소 기준 경로."""
    if is_group_delta(delta):
        return f"{INGREDIENT_GROUPS_REF}/{delta['targetGroupId']}.json"
    return f"{REGULATIONS_REF}/{delta['jurisdiction']}/{delta['targetRuleId']}.json"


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


def candidate_regulation(delta: dict) -> dict | None:
    """새 규정(ADD) delta의 후보 규정. 성분군 delta나 다른 op면 None."""
    if delta.get("op") != "ADD" or is_group_delta(delta):
        return None
    changes = delta.get("proposedChanges")
    if not isinstance(changes, list) or not changes or not isinstance(changes[0], dict):
        return None
    after = changes[0].get("after")
    return after if isinstance(after, dict) else None


# 변환 ---------------------------------------------------------------------------
@dataclass
class Escalation:
    change: int  # 점검 결과 changes의 순번
    rule_id: str | None
    reason: str


@dataclass
class Conversion:
    deltas: list[dict] = field(default_factory=list)  # 시행일을 정한 delta(승인 판정의 delta)
    admissions: dict[str, Admission] = field(default_factory=dict)  # delta id → 승인 판정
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
    def __init__(
        self,
        base: dict[str, bytes],
        store: SnapshotStore,
        base_commit: str,
        hypothetical: bool,
        directory: SourceDirectory,
    ):
        self.base = base
        self.store = store
        self.base_commit = base_commit
        self.hypothetical = hypothetical
        self.directory = directory
        self.regulations: dict[str, tuple[str, str]] = {}  # 규정 ID → (나라, 저장소 기준 경로)
        for path in sorted(base):
            match = _REGULATION_FILE.match(path)
            if match:
                self.regulations[match[2]] = (match[1], path)
        self.documents: dict[str, dict] = {}
        # 규정이 근거로 쓸 수 있는 출처: 원문 스냅샷이 있는 BE 출처 레코드(ADR-0011)
        sources = f"{DATA_DIR}/sources/"
        self.approved_sources = {
            path.removeprefix(sources).removesuffix(".json")
            for path in sorted(base)
            if path.startswith(sources)
            and path.endswith(".json")
            and "/" not in path.removeprefix(sources)
            and json.loads(base[path]).get("snapshot")
        }

    def current_id(self, change: dict) -> str:
        """점검 결과의 출처 ID(예전 점검기 출처 ID일 수 있다) → 지금 BE 출처 ID."""
        return self.directory.current_id(change.get("source_id") or "")

    def evidence(self, change: dict) -> dict:
        source_id, quote = change.get("source_id"), change.get("source_quote")
        if not source_id or not quote:
            raise _Unconvertible("출처나 원문 인용이 없다")
        source_id = self.current_id(change)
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
            path = self.regulations[regulation_id][1]
            self.documents[regulation_id] = json.loads(self.base[path])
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
        source_id = self.current_id(change)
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

    def area(self, change: dict, changed: list[dict]) -> tuple[str, str | None]:
        """delta의 규제 영역과(고르지 못하면) 사람 확인 질문.

        근거 출처의 영역이 하나면 그것이다. 둘 이상이면 바꾸는 규정들(changed)이 근거로 쓰는 출처의
        영역이 모두 겹치는 하나를 고른다. 고르지 못하면 영역 하나를 자리에 두고 질문을 단다.
        """
        entry = self.directory.resolve(change.get("source_id") or "")
        areas = entry.areas if entry else ()
        if len(areas) == 1:
            return areas[0], None
        if not areas:
            return "PHARMACEUTICAL", f"공식 출처 {change.get('source_id')}의 규제 영역을 확인한다"
        shared = set(areas)
        for document in changed:
            for cited in {e.get("sourceId") for e in document.get("evidence", [])}:
                cited_entry = self.directory.resolve(str(cited))
                if cited_entry and cited_entry.areas:
                    shared &= set(cited_entry.areas)
        if changed and len(shared) == 1:
            return shared.pop(), None
        return areas[0], (
            f"공식 출처 {entry.id}는 규제 영역이 여럿({', '.join(areas)})이고 바꾸는 규정으로 "
            "하나를 고르지 못했다. 규제 영역을 확인한다"
        )

    def common(
        self, change: dict, jurisdiction: str, rule_id: str | None, changed: list[dict]
    ) -> dict:
        questions = []
        area, question = self.area(change, changed)
        if question is not None:
            questions.append(question)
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
        country, path = self.regulations[regulation_id]
        regulation = json.loads(self.base[path])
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
            **self.common(change, country, regulation_id, [regulation]),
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
        policy_source = self.current_id(change)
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
            **self.common(
                change,
                rule.get("country") or "",
                regulation_id,
                self.siblings(rule.get("country"), rule_type, policy_source),
            ),
            "beforeRuleRef": None,
            "proposedChanges": [{"path": "", "before": None, "after": candidate}],
        }
        if change.get("note"):
            delta["unresolvedQuestions"].append(change["note"])
        return delta

    def siblings(self, country, rule_type: str, source_id: str) -> list[dict]:
        """새 규정과 같은 나라·규칙 유형이고 같은 출처를 근거로 하는 기존 규정들."""
        found = []
        for regulation_id, (regulation_country, _) in self.regulations.items():
            document = self.regulation(regulation_id)
            cited = {e.get("sourceId") for e in document.get("evidence", [])}
            if (
                regulation_country == country
                and document.get("ruleType") == rule_type
                and source_id in cited
            ):
                found.append(document)
        return found

    def add_member(self, change: dict, regulation_id: str, draft: dict | None) -> dict:
        """성분군 규정의 성분군 파일에 표의 새 성분을 더한다(#326)."""
        group = self.group_of(regulation_id)
        path = f"{INGREDIENT_GROUPS_REF}/{group}.json"
        if path not in self.base:
            raise _Unconvertible(f"정책 원본에 성분군 파일 {group}.json이 없다")
        members = json.loads(self.base[path])["ingredients"]
        rule = change.get("rule") or {}
        ingredient = rule.get("ingredient_inn")
        if not ingredient:
            raise _Unconvertible("새 성분의 이름이 없다")
        if ingredient in members:
            raise _Unconvertible(f"성분 {ingredient}는 이미 성분군 {group}의 구성원이다")
        users = sorted(r for r in self.regulations if self.group_of(r) == group)
        delta = draft or {
            "id": f"UPDATE-GROUP-{group}",
            "targetKind": INGREDIENT_GROUP,
            "op": "UPDATE",
            **self.common(
                change,
                self.regulations[regulation_id][0],
                None,
                [self.regulation(user) for user in users],
            ),
            "targetGroupId": group,
            "beforeGroupRef": f"{INGREDIENT_GROUPS_REF}/{group}.json",
            "proposedChanges": [{"path": "/ingredients", "before": members, "after": [*members]}],
        }
        after = delta["proposedChanges"][0]["after"]
        if ingredient not in after:
            after.append(ingredient)
        questions = delta["unresolvedQuestions"]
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
        # 변환기와 승인 판정은 서로를 쓴다. #341에서 변환기를 따로 떼면 위로 올린다
        from patcher.admission import admit

        converted, result.deltas = result.deltas, []
        for draft in converted:
            admission = admit(draft, self.store, self.base, commit=self.base_commit)
            delta = admission.delta
            candidate = candidate_regulation(delta)
            if candidate is not None and candidate.get("effectiveFrom") is None:
                # 시행일을 근거로도 점검 결과로도 정하지 못하면 완전한 후보 규정이 아니다
                index, rule_id = added[delta["id"]]
                result.escalations.append(
                    Escalation(index, rule_id, "시행일이 없어 완전한 후보 규정을 만들 수 없다")
                )
                continue
            result.deltas.append(delta)
            result.admissions[delta["id"]] = admission
        return result


def deltas_from_check_result(
    report: dict,
    *,
    base: dict[str, bytes],
    store: SnapshotStore,
    base_commit: str,
    hypothetical: bool = False,
    directory: SourceDirectory | None = None,
) -> Conversion:
    """점검 결과의 changes를 Delta v2 목록으로 바꾸고 하나씩 승인 판정을 받는다.

    base는 기준 커밋(base_commit)의 저장소 사본(저장소 기준 경로 → 내용, `runner.repo_snapshot`),
    store는 점검기가 원문 스냅샷을 저장한 곳, directory는 출처 directory(기본은 저장소의 것)다.
    """
    directory = directory or default_directory()
    return _Converter(base, store, base_commit, hypothetical, directory).run(report)
