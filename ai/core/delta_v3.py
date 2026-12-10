"""점검 결과에서 만든 Delta v2를 3.0.0으로 옮기고 현재 정책에 대해 검증한다(#500, ADR-0018).

v2 변환기와 처리 계획(`patcher.logic_plan`)이 이미 거른 항목만 옮긴다. 변경 전 값은 정책 원본의
것이라 현재 정책과 다르면 BE가 거절한다. 기록만 남기며 v2 수정안과 승인에는 영향이 없다.
"""

from __future__ import annotations

from typing import Any

from checker.store import SnapshotStore
from core.admission_v3 import verify_v3

_PATHS = {
    "/target/ingredients": "/targetIngredientIds",
    "/target/ingredientGroup": "/ingredientGroupName",
}
_SHARED = ("id", "jurisdiction", "regulatoryArea", "unresolvedQuestions", "hypothetical")


def _regulation(delta: dict, candidate: dict, groups: dict) -> dict:
    target = candidate["target"]
    group = target.get("ingredientGroup")
    evidence = []
    for item in candidate["evidence"]:
        backing = next((e for e in delta["evidence"] if e["sourceId"] == item["sourceId"]), None)
        if backing is None:
            raise ValueError(f"후보 규정의 근거 {item['sourceId']}가 delta 근거에 없다")
        evidence.append(
            {**item, "sourceSha256": backing["snapshotSha256"], "quote": backing["excerpt"]}
        )
    return {
        "regulationId": delta["targetRuleId"],
        "countryCode": delta["jurisdiction"],
        "direction": candidate["direction"],
        "targetType": target["type"],
        "targetMedicationClass": target.get("medicationClass"),
        "targetDestinationClass": target.get("destinationClass"),
        "ingredientGroupName": group,
        "targetIngredientIds": groups.get(group, []) if group else target.get("ingredients", []),
        "ruleType": candidate["ruleType"],
        "parameters": candidate["parameters"],
        "nextActions": candidate.get("nextActions"),
        "evidence": evidence,
    }


def to_v3(delta: dict, policy: dict) -> dict:
    """3.0.0 계약으로 옮길 수 없으면 ValueError."""
    groups = {group["name"]: group["ingredients"] for group in policy["groups"]}
    is_group = delta.get("targetKind") == "INGREDIENT_GROUP"
    target_id = delta["targetGroupId" if is_group else "targetRuleId"]
    if delta["op"] == "ADD" and not is_group:
        candidate = delta["proposedChanges"][0]["after"]
        changes = [{"path": "", "before": None, "after": _regulation(delta, candidate, groups)}]
    elif delta["op"] == "UPDATE":
        # 성분 목록 하나만 현재 정책의 순서와 맞춘다
        members = (
            groups.get(target_id)
            if is_group
            else next(
                (
                    r["targetIngredientIds"]
                    for r in policy.get("regulations", [])
                    if r["regulationId"] == target_id
                ),
                None,
            )
        )
        list_path = "/ingredients" if is_group else "/targetIngredientIds"
        changes = []
        for change in delta["proposedChanges"]:
            path = _PATHS.get(change["path"], change["path"])
            # 시행일은 3.0.0에 없고, 근거는 모양이 달라 값만 옮길 수 없다
            if path.startswith(("/effective", "/evidence")):
                raise ValueError(f"3.0.0으로 옮길 수 없는 변경 위치: {path}")
            before, after = change["before"], change["after"]
            current = members if path == list_path else None
            # 현재 정책은 성분을 정렬해 두므로, 구성원이 같으면 그 순서로 대조한다
            if current is not None and sorted(current) == sorted(before):
                if set(before) <= set(after):
                    after = [*current, *(item for item in after if item not in before)]
                before = current
            changes.append({"path": path, "before": before, "after": after})
    else:
        # 폐지·대체 근거와 현재 정책 값이 있어야 해서 자동으로 옮기지 않는다
        raise ValueError(f"{delta['op']}는 3.0.0으로 자동 변환하지 않는다")
    return {
        **{key: delta[key] for key in _SHARED},
        "contractVersion": "3.0.0",
        "targetKind": "INGREDIENT_GROUP" if is_group else "REGULATION",
        "targetId": target_id,
        "op": delta["op"],
        "baseStateHash": policy["stateHash"],
        "evidence": delta["evidence"],
        "proposedChanges": changes,
    }


def verify_converted(
    deltas: list[dict],
    results: list[dict],
    store: SnapshotStore,
    policy: dict,
    files: dict[str, bytes],
    *,
    runner: Any,
    future_quotes: set[str],
) -> list[dict]:
    """v2 delta마다 {id, status, reasons, delta, changed}. v2에서 보류한 항목은 검증하지 않는다."""
    held = {item["id"]: item["reasons"] for item in results if item["status"] == "ESCALATED"}
    records = []
    for old in deltas:
        record = {"id": old.get("id"), "status": "ESCALATED", "delta": None, "changed": []}
        try:
            record["delta"] = to_v3(old, policy)
        except (ValueError, KeyError, TypeError) as exc:  # 한 항목의 오류로 기록을 잃지 않는다
            records.append({**record, "reasons": [f"3.0.0으로 옮기지 못함: {exc}"]})
            continue
        # ADR-0018: 이후 시행 예정인 근거의 변경은 승인을 보류한다
        if any(e["excerpt"] in future_quotes for e in old["evidence"]):
            record["delta"]["unresolvedQuestions"] = [
                *record["delta"]["unresolvedQuestions"],
                "이후 시행 예정인 변경이다. 지금 적용해도 되는지 확인한다",
            ]
        if old["id"] in held:
            records.append({**record, "reasons": held[old["id"]]})
            continue
        proposal, changed = verify_v3(record["delta"], store, policy, files, runner=runner)
        records.append(
            {**record, "status": proposal.status, "reasons": proposal.reasons, "changed": changed}
        )
    return records
