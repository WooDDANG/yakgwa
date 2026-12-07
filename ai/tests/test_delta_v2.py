"""Canonical Regulation Delta v2(#287): 공통 fixture, 의미 검사, 점검 결과 변환.

원문 스냅샷은 임시 폴더의 점검기 저장소에 만든 가상 원문이다. 값은 시험용이며 실제 규정이 아니다.
정책 원본은 저장소의 data/policies/를 읽기만 한다.
"""

import copy
import hashlib
import json
from pathlib import Path

import pytest

from checker.store import SnapshotStore, SourceState
from patcher.delta_v2 import check_delta, deltas_from_check_result, schema_errors
from patcher.target import REPO

FIXTURES = REPO / "contracts" / "regulation" / "fixtures" / "delta"
POLICIES = REPO / "data" / "policies"
BASE_COMMIT = "0" * 40
LIMITS_URL = "https://www.ncd.mhlw.go.jp/dl_data/keitai/total.pdf"
PAGE_URL = "https://www.ncd.mhlw.go.jp/en/application2.html"
TABLE_ROWS = [
    {"key": "zolpidem", "aliases": ["zolpidem"], "text": "시험용 행: Zolpidem 150mg"},
    {"key": "codeine", "aliases": ["codeine"], "text": "시험용 행: Codeine 0.5%"},
]
PAGE_LINES = [
    "시험용 원문 첫 줄",
    "시험용 원문: 새 성분 testamine은",
    "최대 200mg까지 허가 없이 반입한다",
]


def fixtures(kind: str) -> list[Path]:
    return sorted((FIXTURES / kind).glob("*.json"))


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


COLLECTED_AT = "2026-12-01T00:00:00Z"  # 시험용 원문 스냅샷의 수집 시각


def save(
    store: SnapshotStore,
    source_id: str,
    url: str,
    lines,
    rows=None,
    *,
    at: str = COLLECTED_AT,
    last_modified: str | None = None,
) -> str:
    raw = ("\n".join(lines) + json.dumps(rows)).encode("utf-8")
    sha = hashlib.sha256(raw).hexdigest()
    state = SourceState(
        url=url, raw_sha256=sha, checked_at=at, changed_at=at, last_modified=last_modified
    )
    store.save_version(source_id, state, lines, raw, "pdf", rows)
    return sha


@pytest.fixture
def store(tmp_path) -> SnapshotStore:
    store = SnapshotStore(tmp_path / "state")
    save(store, "ncd-psychotropics-list", LIMITS_URL, ["표 밖의 글"], TABLE_ROWS)
    save(store, "ncd-application", PAGE_URL, PAGE_LINES)
    return store


# 공통 fixture -------------------------------------------------------------------
def test_there_are_valid_and_invalid_fixtures():
    assert fixtures("valid") and fixtures("invalid")


@pytest.mark.parametrize("path", fixtures("valid"), ids=lambda p: p.name)
def test_valid_fixtures_pass_the_generated_schema(path):
    assert schema_errors(load(path)) == []


@pytest.mark.parametrize("path", fixtures("invalid"), ids=lambda p: p.name)
def test_invalid_fixtures_fail_the_generated_schema(path):
    assert schema_errors(load(path)) != []


# 의미 검사 -----------------------------------------------------------------------
def with_evidence(store: SnapshotStore, locator: str, excerpt: str) -> dict:
    delta = load(FIXTURES / "valid" / "add-candidate.json")
    state, _ = store.load("ncd-application")
    delta["evidence"] = [
        {
            "sourceId": "ncd-application",
            "snapshotSha256": state.raw_sha256,
            "locator": locator,
            "excerpt": excerpt,
        }
    ]
    return delta


def test_excerpt_found_at_the_locator_is_valid(store):
    delta = with_evidence(store, "line:2-3", "새 성분 testamine은 최대 200mg까지")
    delta["hypothetical"] = False
    check = check_delta(delta, store)
    assert check.errors == []
    assert check.approvable


@pytest.mark.parametrize(
    ("locator", "excerpt", "error"),
    [
        ("line:1", "새 성분 testamine은", "발췌가 위치 'line:1'의 원문에 없다"),
        ("line:9", "시험용 원문 첫 줄", "원문 스냅샷에 위치 'line:9'가 없다"),
        ("page 3", "시험용 원문 첫 줄", "원문 스냅샷에 위치 'page 3'가 없다"),
    ],
)
def test_excerpt_not_at_the_locator_is_invalid(store, locator, excerpt, error):
    check = check_delta(with_evidence(store, locator, excerpt), store)
    assert check.errors == [f"evidence/0: {error}"]
    assert not check.approvable


def test_unknown_snapshot_is_invalid(store):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta["evidence"][0]["snapshotSha256"] = "f" * 64
    (error,) = check_delta(delta, store).errors
    assert "원문 스냅샷 ncd-application@ffffffffffff이 없다" in error


def test_older_snapshot_in_history_is_found(store):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    save(store, "ncd-application", PAGE_URL, ["바뀐 원문"])
    assert check_delta(delta, store).errors == []


def test_table_row_locator(store):
    delta = with_evidence(store, "row:zolpidem", "Zolpidem 150mg")
    delta["evidence"][0]["sourceId"] = "ncd-psychotropics-list"
    delta["evidence"][0]["snapshotSha256"] = store.load("ncd-psychotropics-list")[0].raw_sha256
    assert check_delta(delta, store).errors == []
    delta["evidence"][0]["locator"] = "row:codeine"
    assert check_delta(delta, store).errors != []


def test_before_rule_ref_must_match_jurisdiction_and_rule(store):
    delta = load(FIXTURES / "valid" / "update-parameter.json")
    delta["beforeRuleRef"] = "data/policies/regulations/JP/other-rule.json"
    errors = check_delta(delta, store).errors
    assert "beforeRuleRef: data/policies/regulations/JP/fixture-jp-days-limit.json이어야 한다" in (
        errors
    )


@pytest.mark.parametrize(
    ("change", "blocker"),
    [
        ({"unresolvedQuestions": ["번역을 확인한다"]}, "미해결 질문 1개"),
        ({"hypothetical": True}, "만든 규칙(가상)으로 된 변경"),
    ],
)
def test_unknown_date_or_open_questions_are_not_approvable(store, change, blocker):
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta.update({"hypothetical": False, **change})
    check = check_delta(delta, store)
    assert check.valid
    assert check.blockers == [blocker]
    assert not check.approvable


@pytest.mark.parametrize(
    "change",
    [
        {"effectiveDateStatus": "UNKNOWN", "effectiveDate": None},
        {"effectiveDateStatus": "UNVERIFIED"},
    ],
)
def test_the_effective_date_never_blocks_approval(store, change):
    """시행일 때문에 승인 불가가 되지 않는다(#325)."""
    delta = with_evidence(store, "line:1", "시험용 원문 첫 줄")
    delta.update({"hypothetical": False, **change})
    check = check_delta(delta, store)
    assert check.valid and check.blockers == [] and check.approvable


def test_schema_invalid_delta_is_not_approvable(store):
    check = check_delta(load(FIXTURES / "invalid" / "remove-without-removal-basis.json"), store)
    assert not check.valid and not check.approvable


# 점검 결과 변환 ----------------------------------------------------------------------
def table_update(rule_id: str, field: str, old, new, quote: str, **extra) -> dict:
    return {
        "op": "UPDATE",
        "rule_id": rule_id,
        "field": field,
        "old": old,
        "new": new,
        "effective_from": None,
        "source_id": "ncd-psychotropics-list",
        "source_url": LIMITS_URL,
        "source_quote": quote,
        **extra,
    }


def new_rule(**rule) -> dict:
    return {
        "op": "ADD",
        "rule": {
            "rule_id": "JP-IMPORT-testamine-amount",
            "country": "JP",
            "direction": "IMPORT",
            "ingredient_inn": "testamine",
            "condition_type": "quantity_limit",
            "value": 200,
            "unit": "mg",
            "verdict_if_triggered": "APPROVAL_REQUIRED",
            "effective_from": "2027-04-01",
            **rule,
        },
        "source_id": "ncd-application",
        "source_url": PAGE_URL,
        "source_quote": "새 성분 testamine은 최대 200mg까지",
        "note": "ingredient_inn은 목록 표기를 옮긴 것이라 WHO INN 확인이 필요하다",
    }


def convert(store, *changes, **options):
    return deltas_from_check_result(
        {"changes": list(changes)},
        policy_root=POLICIES,
        store=store,
        base_commit=BASE_COMMIT,
        **options,
    )


def test_update_maps_the_rule_row_back_to_the_regulation_file(store):
    result = convert(
        store,
        table_update("jp-psychotropic-zolpidem:zolpidem", "value", 300, 150, "Zolpidem 150mg"),
        hypothetical=True,
    )
    (delta,) = result.deltas
    assert result.escalations == []
    assert delta["op"] == "UPDATE"
    assert delta["targetRuleId"] == "jp-psychotropic-zolpidem"
    assert delta["beforeRuleRef"] == "data/policies/regulations/JP/jp-psychotropic-zolpidem.json"
    assert delta["basePolicyCommit"] == BASE_COMMIT
    assert delta["regulatoryArea"] == "CONTROLLED_SUBSTANCE"
    assert delta["proposedChanges"] == [
        {"path": "/parameters/maximum", "before": 300, "after": 150}
    ]
    (evidence,) = delta["evidence"]
    assert evidence["locator"] == "row:zolpidem"
    assert evidence["snapshotSha256"] == store.load("ncd-psychotropics-list")[0].raw_sha256
    # 점검 결과에 시행일이 없어도 근거 출처의 업데이트 일자(여기서는 수집 시점)로 정한다(#325)
    assert (delta["effectiveDateStatus"], delta["effectiveDate"]) == (
        "SNAPSHOT_COLLECTED_DATE",
        COLLECTED_AT[:10],
    )
    assert "ncd-psychotropics-list" in delta["effectiveDateReason"]
    check = result.checks[delta["id"]]
    assert check.valid
    assert check.blockers == ["만든 규칙(가상)으로 된 변경"]


def test_updates_of_one_regulation_become_one_delta(store):
    result = convert(
        store,
        table_update("jp-psychotropic-zolpidem:zolpidem", "value", 300, 150, "Zolpidem 150mg"),
        table_update("jp-psychotropic-zolpidem:zolpidem", "unit", "mg", "g", "Zolpidem 150mg"),
    )
    (delta,) = result.deltas
    assert [c["path"] for c in delta["proposedChanges"]] == [
        "/parameters/maximum",
        "/parameters/unit",
    ]
    assert len(delta["evidence"]) == 1


def test_update_of_a_shared_regulation_asks_a_question(store):
    result = convert(
        store,
        table_update("jp-codeine:codeine", "value", 1, 0.5, "Codeine 0.5%"),
    )
    (delta,) = result.deltas
    assert delta["proposedChanges"] == [{"path": "/parameters/maximum", "before": 1, "after": 0.5}]
    assert any("codeine 성분 밖에도 적용된다" in q for q in delta["unresolvedQuestions"])
    assert not result.checks[delta["id"]].approvable


def test_add_builds_a_complete_candidate_regulation(store):
    result = convert(store, new_rule())
    (delta,) = result.deltas
    assert result.escalations == []
    assert delta["op"] == "ADD"
    assert delta["targetRuleId"] == "jp-import-testamine-amount"
    assert delta["beforeRuleRef"] is None
    (change,) = delta["proposedChanges"]
    assert change["path"] == "" and change["before"] is None
    assert change["after"] == {
        "direction": "IMPORT",
        "effectiveFrom": "2027-04-01",
        "effectiveTo": None,
        "target": {"type": "INGREDIENTS", "ingredients": ["testamine"]},
        "ruleType": "quantity_limit",
        "parameters": {"maximum": "200", "unit": "mg", "onExceed": "APPROVAL_REQUIRED"},
        "evidence": [{"sourceId": "ncd-application", "locator": "line:2-3"}],
    }
    # 점검 결과(모델·표)가 적은 시행일은 근거 출처의 업데이트 일자로 덮어쓴다(#325)
    assert (delta["effectiveDateStatus"], delta["effectiveDate"]) == (
        "SNAPSHOT_COLLECTED_DATE",
        COLLECTED_AT[:10],
    )
    assert delta["unresolvedQuestions"] == [
        "ingredient_inn은 목록 표기를 옮긴 것이라 WHO INN 확인이 필요하다"
    ]
    check = result.checks[delta["id"]]
    assert check.valid and not check.approvable


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (
            {
                "op": "REMOVE",
                "rule_id": "jp-psychotropic-zolpidem:zolpidem",
                "source_id": "ncd-psychotropics-list",
                "source_quote": "Zolpidem 150mg",
            },
            "폐지·대체 근거가 없다",
        ),
        (new_rule(effective_from=None), "시행일이 없어 완전한 후보 규정을 만들 수 없다"),
        (new_rule(condition_type="days_supply_limit"), "doseSource"),
        (new_rule(rule_id="jp-codeine"), "규정 jp-codeine가 이미 있다"),
        (
            table_update("JP-IMPORT-demo-days:demo", "value", 30, 15, "Zolpidem 150mg"),
            "정책 원본에 규정 'JP-IMPORT-demo-days'가 없다",
        ),
        (
            table_update("jp-psychotropic-zolpidem:zolpidem", "value", 300, 150, "원문에 없는 글"),
            "인용을 원문 스냅샷(ncd-psychotropics-list)에서 찾지 못했다",
        ),
        (
            table_update(
                "jp-prohibited:heroin",
                "verdict_if_triggered",
                "PROHIBITED",
                "APPROVAL_REQUIRED",
                "Zolpidem 150mg",
            ),
            "prohibited 규정의 verdict_if_triggered은 규정 파일 값 하나로 옮길 수 없다",
        ),
    ],
)
def test_unconvertible_changes_are_escalated(store, change, reason):
    result = convert(store, change)
    assert result.deltas == []
    (escalation,) = result.escalations
    assert reason in escalation.reason


def test_conversion_does_not_touch_policy_files(store):
    before = {p: p.read_bytes() for p in POLICIES.rglob("*.json")}
    convert(
        store,
        new_rule(),
        copy.deepcopy(
            table_update("jp-psychotropic-zolpidem:zolpidem", "value", 300, 150, "Zolpidem 150mg")
        ),
    )
    assert {p: p.read_bytes() for p in POLICIES.rglob("*.json")} == before
