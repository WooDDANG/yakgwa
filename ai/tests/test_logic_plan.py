"""일본 원문 변경의 표준 로직 유형 단위 처리(#462).

정책 원본은 저장소의 data/policies/(확정 규칙 38개, 설계 기록 포함)를 읽은 기준 커밋 사본이다.
원문 스냅샷과 바뀐 값은 시험용이고, 모델과 샌드박스는 대역이다(실제 모델·외부 사이트·도커 없음).
"""

import copy
import json

import pytest
from test_backend_run import CHECK_RESULT, Sandbox
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_delta_apply import repo_with_capabilities as repo_with_capabilities  # noqa: F401
from test_delta_apply import store as store  # noqa: F401 - pytest fixture
from test_delta_v2 import BASE, CONTROLLED_ROWS, CONTROLLED_URL, new_row, save

from patcher.backend import BackendHarness
from patcher.logic_plan import CODE, DATA, HUMAN, LogicPlanner, branch_of_plan
from patcher.pr_body import render_pr_body
from patcher.proposal import write_outputs

ZOLPIDEM = "data/policies/regulations/JP/jp-psychotropic-zolpidem.json"
CODEINE = "data/policies/regulations/JP/jp-codeine.json"
LOGIC_TYPES = "data/policies/jp-reference/canonical_logic_types.json"


def planner(base=BASE) -> LogicPlanner:
    return LogicPlanner(base)


def limit_change(**fields) -> dict:
    return {
        "op": "UPDATE",
        "rule_id": "jp-psychotropic-zolpidem:zolpidem",
        "field": "value",
        "old": 300,
        "new": 150,
        "source_id": "ncd-psychotropic-limits",  # 예전 점검기 출처 ID
        "source_quote": "Zolpidem 150mg",
        **fields,
    }


def list_addition(name="testamine") -> dict:
    return new_row(name, "approval_required", f"{name.title()} N")


def with_logic_plan(canonical_id: str, engine_plan: str) -> dict:
    """표준 로직 유형의 엔진 적용 계획만 바꾼 기준 사본."""
    base = dict(BASE)
    table = json.loads(base[LOGIC_TYPES])
    for row in table["rows"]:
        if row["canonical_id"] == canonical_id:
            row["engine_plan"] = engine_plan
    base[LOGIC_TYPES] = json.dumps(table).encode()
    return base


def only(plans):
    (plan,) = plans.values()
    return plan


# 엔진 적용 계획 → 갈래 ---------------------------------------------------------------------
@pytest.mark.parametrize(
    ("engine_plan", "branch"),
    [
        ("existing", DATA),
        ("existing_extend", DATA),
        ("new_handler", CODE),
        ("existing_extend+classify_stage", CODE),
        ("deferred_D21", HUMAN),
        ("out_of_scope", HUMAN),
        ("not_a_rule", HUMAN),
        ("", HUMAN),
    ],
)
def test_the_engine_plan_decides_the_branch(engine_plan, branch):
    assert branch_of_plan(engine_plan) == branch


# 예시 원문 변경 3종 -----------------------------------------------------------------------
def test_a_psychotropic_limit_number_change_is_a_data_fix():
    """향정 상한 숫자 변경은 해석 결정(D1·D4)에 묶인 규칙이어도 숫자만 바뀌어 데이터 수정안이다."""
    plan = only(planner().plan({"changes": [limit_change()]}))
    assert plan.branch == DATA
    assert plan.regulation_ids == ["jp-psychotropic-zolpidem"]
    assert plan.logic_types == ["V3_per_substance_total_cap"]
    assert plan.engine_plans == ["existing"]
    assert plan.decisions == ["D1", "D4"]  # 검토자가 확인할 묶인 결정을 남긴다
    assert plan.source_id == "ncd-psychotropics-list"
    assert any("묶인 결정(D1, D4)" in reason for reason in plan.reasons)
    # 근거는 출처 ID·파일·줄·인용으로 이어진다
    assert plan.citations
    first = plan.citations[0]
    assert first.source_id and first.file and first.line_start and first.quote


def test_a_list_addition_follows_the_engine_plan():
    """목록에 물질 추가: 엔진 적용 계획이 데이터 확장이면 데이터 수정, 새 처리기면 코드 수정이다."""
    report = {"changes": [list_addition()]}
    plan = only(planner().plan(report))
    assert (plan.branch, plan.logic_types) == (DATA, ["V2_prior_permit", "C1_list_membership"])
    assert plan.groups == ["jp-narcotics"]
    # 같은 변경인데 목록 포함 유형의 엔진 적용 계획이 새 처리기라면 코드 수정이다
    plan = only(planner(with_logic_plan("C1_list_membership", "new_handler")).plan(report))
    assert plan.branch == CODE
    assert any("코드 수정" in reason for reason in plan.reasons)


def test_a_change_to_text_bound_to_an_interpretation_decision_goes_to_a_person():
    """해석 결정에 묶인 문구가 바뀌면 자동으로 고치지 않는다."""
    review = {
        "type": "UNCLEAR",
        "reason": "NOTE_CHANGED",
        "rule_id": "jp-codeine:codeine",
        "source_id": "ncd-controlled-list",
        "note": "시험용: 주석 문구가 바뀌었다",
    }
    plan = only(planner().plan({"needs_review": [review]}))
    assert (plan.branch, plan.decisions) == (HUMAN, ["D2"])
    assert "해석에 기댄 결정(D2)" in plan.reasons[0]
    # 숫자가 아닌 값(판정)을 바꾸는 변경도 마찬가지다
    verdict = limit_change(field="verdict_if_triggered", old="APPROVAL_REQUIRED", new="PROHIBITED")
    assert only(planner().plan({"changes": [verdict]})).branch == HUMAN


def test_a_changed_wording_without_a_rule_is_linked_by_its_quote():
    """규칙을 짚지 않은 바뀐 본문은 같은 출처를 인용한 규칙에 이어진다."""
    quote = json.loads(BASE[ZOLPIDEM])["evidence"][0]["quote"]
    item = {
        "type": "TEXT_CHANGED",
        "source_id": "jp-narcotics-act",
        "hunks": [{"op": "replace", "removed": [quote], "added": ["다른 글"]}],
    }
    plan = only(planner().plan({"needs_review": [item]}))
    assert "jp-psychotropic-zolpidem" in plan.regulation_ids
    assert plan.branch == HUMAN  # 같은 인용을 쓰는 규칙이 해석 결정에 묶여 있다


def test_changes_that_do_not_touch_japanese_rules_are_not_planned():
    other = limit_change(rule_id="kr-something:zolpidem")
    assert planner().plan({"changes": [other]}) == {}
    assert (
        LogicPlanner({k: v for k, v in BASE.items() if "jp-reference" not in k}).plan(
            {"changes": [limit_change()]}
        )
        == {}
    )


# 인용 검증 --------------------------------------------------------------------------------
def with_verification(path: str, verified_by_index: dict[int, bool]) -> dict:
    base = dict(BASE)
    document = json.loads(base[path])
    for index, verified in verified_by_index.items():
        document["evidence"][index].setdefault("quoteVerification", {})["verified"] = verified
    base[path] = json.dumps(document).encode()
    return base


def test_a_citation_that_failed_verification_is_never_used():
    document = json.loads(BASE[ZOLPIDEM])
    failed = document["evidence"][0]
    base = with_verification(ZOLPIDEM, {0: False})
    plan = only(planner(base).plan({"changes": [limit_change()]}))
    assert plan.branch == DATA  # 나머지 근거가 검증을 통과했다
    assert failed["quote"] not in [c.quote for c in plan.citations]
    assert [(r["source_id"], r["locator"]) for r in plan.rejected] == [
        (failed["sourceId"], failed["locator"])
    ]
    assert any("인용 검증에 실패한 근거는" in reason for reason in plan.reasons)


def test_a_rule_without_a_verified_citation_goes_to_a_person():
    evidence = json.loads(BASE[ZOLPIDEM])["evidence"]
    quoted = [i for i, item in enumerate(evidence) if item.get("quote")]
    count = len(quoted)
    base = with_verification(ZOLPIDEM, dict.fromkeys(quoted, False))
    plan = only(planner(base).plan({"changes": [limit_change()]}))
    assert (plan.branch, plan.citations) == (HUMAN, [])
    assert len(plan.rejected) == count
    assert any("검증을 통과한 근거가 없어" in reason for reason in plan.reasons)


def test_a_regulation_without_a_curated_rule_is_not_planned():
    base = dict(BASE)
    document = json.loads(base[ZOLPIDEM])
    for evidence in document["evidence"]:  # 규칙 DB 확정 규칙과의 이음을 끊고 인용만 둔다
        evidence["locator"] = evidence["locator"].replace("확정 규칙 ", "규칙 ")
    base[ZOLPIDEM] = json.dumps(document).encode()
    assert planner(base).plan({"changes": [limit_change()]}) == {}  # 확정 규칙에서 온 규정이 아니다


# 실행: 갈래마다 수정안이 되거나 사람 확인으로 끝난다 ---------------------------------------------
def propose(root, store, changes=(), needs_review=(), sandbox=None):
    sandbox = sandbox or Sandbox()
    harness = BackendHarness(sandbox, store, root, log=lambda _: None)
    report = {**CHECK_RESULT, "changes": list(changes), "needs_review": list(needs_review)}
    state, patch = harness.propose("시험", run_id="r1", purpose="operation", check_result=report)
    return state, patch, sandbox


def test_a_limit_change_becomes_a_pr_with_rules_quotes_and_places(
    tmp_path, repo_with_capabilities, store
):
    root, _ = repo_with_capabilities
    state, patch, sandbox = propose(root, store, [limit_change()])
    assert (state.status, state.approvable, len(sandbox.calls)) == ("VALIDATED", True, 1)
    (plan,) = [p for p in state.logic_plans if p["branch"] == DATA]
    assert plan["delta_ids"] == ["UPDATE-jp-psychotropic-zolpidem"]
    body = render_pr_body(state)
    assert "jp-psychotropic-zolpidem" in body and "`/parameters/maximum`: 300 → 150" in body
    assert "V3_per_substance_total_cap" in body and "D1, D4" in body
    assert "normalized/laws/" in body  # 근거의 원문 파일과 줄
    assert "第五十条の八" in body  # 근거 인용
    assert "ncd-psychotropics-list" in body and "row:zolpidem" in body  # 바뀐 원문 위치
    assert "독립 정답 검사: 이 실행은 하지 않았다" in body
    folder = write_outputs(state, tmp_path / "out", patch=patch)
    assert (folder / "pr-body.md").read_text(encoding="utf-8") == body
    plans = json.loads((folder / "logic-plans.json").read_text(encoding="utf-8"))
    assert plans["plans"][0]["branch"] == DATA
    assert "## 표준 로직 유형별 처리" in (folder / "report.md").read_text(encoding="utf-8")
    assert "logic_plans" not in json.loads((folder / "proposal.json").read_text(encoding="utf-8"))


def test_a_list_addition_becomes_a_group_member_fix(tmp_path, repo_with_capabilities, store):
    root, _ = repo_with_capabilities
    save(store, "ncd-controlled-list", CONTROLLED_URL, ["표 밖의 글"], CONTROLLED_ROWS)
    row = {k: v for k, v in list_addition().items() if k != "note"}
    state, _, _ = propose(root, store, [row])
    assert (state.status, state.approvable) == ("VALIDATED", True)
    assert list(state.files) == ["data/policies/ingredient-groups/jp-narcotics.json"]
    body = render_pr_body(state)
    assert "성분 testamine 추가" in body and "C1_list_membership" in body


def test_a_bound_change_stays_out_of_the_proposal_and_never_reaches_research(
    tmp_path, repo_with_capabilities, store
):
    root, _ = repo_with_capabilities
    verdict = limit_change(field="verdict_if_triggered", old="APPROVAL_REQUIRED", new="PROHIBITED")
    review = {"type": "UNCLEAR", "reason": "NOTE_CHANGED", "rule_id": "jp-codeine:codeine"}
    state, patch, sandbox = propose(root, store, [verdict], [review])
    assert (state.status, patch, sandbox.calls) == ("ESCALATED", "", [])
    assert state.approvable is False
    items = {i["id"]: i for i in state.delta_results}
    assert {i["route"] for i in items.values()} == {"ESCALATE"}
    assert "해석에 기댄 결정(D1, D4)" in items["check_result/changes/0"]["reasons"][0]
    assert "해석에 기댄 결정(D2)" in items["check_result/needs_review/0"]["reasons"][0]
    assert render_pr_body(state) is None  # 수정안이 없으니 PR 본문도 없다


def test_a_change_that_needs_new_engine_code_is_a_code_fix(repo_with_capabilities, store):
    """엔진 적용 계획이 새 처리기인 목록 추가는 CODE 경로로 끝난다(데이터를 쓰지 않는다)."""
    root, _ = repo_with_capabilities
    # 저장소 사본의 설계 기록을 바꿔 커밋한다(실제 설계 기록은 건드리지 않는다)
    from test_delta_apply import git

    path = root / LOGIC_TYPES
    table = json.loads(path.read_text(encoding="utf-8"))
    for row in table["rows"]:
        if row["canonical_id"] == "C1_list_membership":
            row["engine_plan"] = "new_handler"
    path.write_text(json.dumps(table, ensure_ascii=False), encoding="utf-8")
    git(root, "commit", "-aqm", "plan")
    save(store, "ncd-controlled-list", CONTROLLED_URL, ["표 밖의 글"], CONTROLLED_ROWS)
    row = {k: v for k, v in list_addition().items() if k != "note"}
    state, patch, sandbox = propose(root, store, [row])
    (item,) = state.delta_results
    assert (item["status"], item["route"]) == ("ESCALATED", "CODE")
    assert "CODE 경로" in item["reasons"][0] and "새 처리기" in item["reasons"][1]
    assert (state.status, patch, sandbox.calls, state.files) == ("ESCALATED", "", [], {})


def test_the_pr_body_waits_for_the_sandbox_and_the_answer_key(repo_with_capabilities, store):
    root, _ = repo_with_capabilities
    state, _, _ = propose(root, store, [limit_change()])
    assert render_pr_body(state) is not None
    failed = copy.deepcopy(state)
    failed.ground_truth = {"total": 2, "failed": 1, "error": None, "cases": [], "source": "x"}
    assert render_pr_body(failed) is None  # 정답을 틀린 수정안은 PR이 되지 않는다
    passed = copy.deepcopy(state)
    passed.ground_truth = {"total": 2, "failed": 0, "error": None, "cases": [], "source": "x"}
    assert "기대 판정 2개 모두 통과" in render_pr_body(passed)
    failed_sandbox = copy.deepcopy(state)
    failed_sandbox.approvable = False
    assert render_pr_body(failed_sandbox) is None
