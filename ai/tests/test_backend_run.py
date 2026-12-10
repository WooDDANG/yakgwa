"""실제 BE 대상 유지보수 실행과 운영·시연 요청 분리(#290).

정책 원본은 저장소의 data/policies/와 capability 목록을 임시 Git 저장소에 복사한 사본이다(저장소는
읽기만 한다). 원문 스냅샷은 임시 폴더의 가상 원문이고 바꾸는 값은 시험용이며 실제 규정이 아니다.
검증 샌드박스는 대역(Recorder)이고, 실제 저장소 검증 이미지(yakgwa-repo-runner)가 있으면 실제
저장소 사본을 정책 적재 검증과 BE 정책 시험으로도 검증한다.
"""

import hashlib
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from test_api import HEADERS, TOKEN
from test_contracts import errors
from test_delta_apply import (
    PRESCRIPTION_DAYS,
    ZOLPIDEM,
    Recorder,
    approvable,
    git,
    update,
)
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_delta_apply import repo_with_capabilities as repo_with_capabilities  # noqa: F401
from test_delta_apply import store as store  # noqa: F401 - pytest fixture
from test_delta_v2 import COLLECTED_AT, LIMITS_URL

from api import worker
from api.app import create_app
from api.runs import RunManager
from core.runner import RepoRunner, ValidationResult
from core.target import REPO
from patcher.backend import BackendHarness, RunError
from patcher.proposal import write_outputs

FAILED = ValidationResult(
    ok=False,
    policy_load={
        "ok": False,
        "files": 1,
        "counts": None,
        "errors": ["regulations/JP/x.json: 시험용 실패"],
    },
)


class Inline:
    """유지보수 실행을 그 자리에서 하고 끝난 프로세스."""

    def __init__(self, folder, make_backend, **makers):
        worker.run(folder, make_backend, **makers)

    def poll(self):
        return 0

    def kill(self):
        pass


class Sandbox(Recorder):
    """delta마다 정해 둔 결과를 돌려주는 검증 샌드박스 대역(바뀐 파일로 delta를 가린다)."""

    def __init__(self, fail_paths=()):
        super().__init__()
        self.fail_paths = set(fail_paths)

    def validate(self, files, format_paths=()):
        self.calls.append((files, list(format_paths)))
        if self.fail_paths & set(format_paths):
            return FAILED, {}
        return self.result, {}


def client_for(tmp_path, root, store, sandbox, **makers):
    def make_backend(run_id, on_stage):
        return BackendHarness(sandbox, store, root, on_stage=on_stage, log=lambda _: None)

    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: Inline(folder, make_backend, **makers),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    return TestClient(create_app(manager, TOKEN, watch=False))


def operation(*deltas, **fields) -> dict:
    return {
        "purpose": "operation",
        "input": {"kind": "deltas_v2", "deltas": list(deltas)},
        **fields,
    }


def results(client, run_id) -> tuple[dict, dict | None, str]:
    run = client.get(f"/runs/{run_id}", headers=HEADERS).json()
    proposal = client.get(f"/runs/{run_id}/proposal", headers=HEADERS)
    report = client.get(f"/runs/{run_id}/report", headers=HEADERS).text
    return run, proposal.json() if proposal.status_code == 200 else None, report


# 실제 BE 대상: DATA 수정안과 검증 결과 ------------------------------------------------------
def test_an_operation_run_makes_one_data_proposal_on_the_backend(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    before = (root / ZOLPIDEM).read_bytes()
    sandbox = Sandbox()
    client = client_for(tmp_path, root, store, sandbox)
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    run = client.post("/runs", json=operation(delta), headers=HEADERS)
    assert run.status_code == 202
    run, proposal, report = results(client, run.json()["run_id"])
    assert errors("maintenance-run", run) == []
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "VALIDATED", True)
    assert (run["purpose"], run["target"], run["input_kind"]) == (
        "operation",
        "backend",
        "deltas_v2",
    )
    # 실행 기록에 기준 커밋과 대상 지문이 남는다(E2E01의 일부)
    assert run["base_commit"] == base and len(run["base_fingerprint"]) == 64
    assert [(i["id"], i["status"], i["route"]) for i in run["delta_results"]] == [
        ("D1", "VALIDATED", "DATA")
    ]
    assert errors("change-proposal", proposal) == []
    assert (proposal["target"], proposal["target_kind"], proposal["purpose"]) == (
        ".",
        "backend",
        "operation",
    )
    assert proposal["base_commit"] == base
    assert proposal["base_fingerprint"] == run["base_fingerprint"]
    assert list(proposal["files"]) == [ZOLPIDEM]
    assert proposal["regulation_deltas"] == [delta]
    assert [a["kind"] for a in proposal["validation_attempts"]] == ["SANDBOX"]
    assert f"커밋 {base[:12]}" in report and run["base_fingerprint"][:12] in report
    assert "## Delta v2 처리 결과" in report
    # diff는 기준 커밋에 그대로 적용되고, 실제 작업 트리는 바뀌지 않는다
    patch = tmp_path / "proposal.diff"
    patch.write_text(client.get(f"/runs/{run['run_id']}/diff", headers=HEADERS).text, "utf-8")
    git(root, "apply", "--check", str(patch))
    assert (root / ZOLPIDEM).read_bytes() == before
    assert git(root, "status", "--porcelain") == ""


def test_validated_deltas_are_combined_and_validated_together(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    client = client_for(tmp_path, root, store, sandbox)
    first = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    second = {
        **update(store, base, "jp-days-supply-prescription", ("/parameters/maxDays", 30, 14)),
        "id": "D2",
    }
    run_id = client.post("/runs", json=operation(first, second), headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    assert (run["result"], run["approvable"]) == ("VALIDATED", True)
    assert sorted(proposal["files"]) == sorted([ZOLPIDEM, PRESCRIPTION_DAYS])
    assert len(sandbox.calls) == 3  # delta마다 한 번, 합친 수정안 한 번
    combined, format_paths = sandbox.calls[-1]
    assert sorted(format_paths) == sorted([ZOLPIDEM, PRESCRIPTION_DAYS])
    assert json.loads(combined[ZOLPIDEM])["parameters"]["maximum"] == 150
    assert json.loads(combined[PRESCRIPTION_DAYS])["parameters"]["maxDays"] == 14
    assert [a.get("delta") for a in proposal["validation_attempts"]] == ["D1", "D2", None]


def test_failed_and_escalated_items_are_reported_with_their_reasons(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox(fail_paths=[PRESCRIPTION_DAYS]))
    good = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    failing = {
        **update(store, base, "jp-days-supply-prescription", ("/parameters/maxDays", 30, 14)),
        "id": "D2",
    }
    stale = {
        **update(store, base, "jp-narcotics", ("/parameters/maximum", 999, 1)),
        "id": "D3",
    }
    overlapping = {**good, "id": "D4"}
    body = operation(good, failing, stale, overlapping)
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, proposal, report = results(client, run_id)
    assert (run["result"], run["approvable"]) == ("VALIDATED", True)
    items = {item["id"]: item for item in run["delta_results"]}
    assert {k: v["status"] for k, v in items.items()} == {
        "D1": "VALIDATED",
        "D2": "FAILED",
        "D3": "ESCALATED",
        "D4": "ESCALATED",
    }
    assert any("시험용 실패" in reason for reason in items["D2"]["reasons"])
    assert any("기준 커밋" in reason for reason in items["D3"]["reasons"])
    assert any("같은 파일" in reason for reason in items["D4"]["reasons"])
    # 수정안에는 검증 통과 항목만 들어간다
    assert list(proposal["files"]) == [ZOLPIDEM]
    detail = {item["id"]: item for item in proposal["delta_results"]}
    assert detail["D2"]["diff"] and detail["D2"]["validation"]["ok"] is False
    assert detail["D3"]["diff"] == "" and detail["D3"]["validation"] is None
    for item_id in ("D2", "D3", "D4"):
        assert f"| {item_id} |" in report
    assert "검증 실패" in report and "사람 확인 필요" in report


def test_only_failed_items_make_a_failed_proposal(tmp_path, repo_with_capabilities, store):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox(fail_paths=[ZOLPIDEM]))
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    run_id = client.post("/runs", json=operation(delta), headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    assert (run["result"], run["approvable"]) == ("FAILED", False)
    assert errors("change-proposal", proposal) == []
    assert proposal["validation"]["ok"] is False


def test_a_delta_from_another_base_commit_is_escalated(tmp_path, repo_with_capabilities, store):
    root, base = repo_with_capabilities
    first = git(root, "rev-list", "--max-parents=0", "HEAD")
    client = client_for(tmp_path, root, store, Sandbox())
    delta = update(store, first, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    run_id = client.post("/runs", json=operation(delta), headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    assert (run["result"], run["base_commit"], proposal) == ("ESCALATED", base, None)
    assert "기준 커밋" in run["delta_results"][0]["reasons"][0]
    # 요청에 그 기준 커밋을 주면 그 커밋의 사본에 만든다
    body = operation(delta, base_commit=first)
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, _, _ = results(client, run_id)
    assert (run["result"], run["base_commit"]) == ("VALIDATED", first)


def test_an_unknown_base_commit_is_a_run_error(tmp_path, repo_with_capabilities, store):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox())
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    body = operation(delta, base_commit="f" * 40)
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, _, _ = results(client, run_id)
    assert run["status"] == "ERROR" and "기준 커밋" in run["error"]


# 점검 결과 입력 -----------------------------------------------------------------------------
CHECK_RESULT = {
    "report_id": "2026-12-07T00-00-00Z",
    "checked_at": "2026-12-07T00:00:00Z",
    "sources_checked": 1,
    "summary": {},
    "changes": [],
    "needs_review": [],
    "llm_dismissed": [],
    "source_alerts": [],
}
# zolpidem 상한 300 → 150(시험용 값). 점검 결과의 시행일은 근거 출처 문서의 업데이트 일자로 바뀐다
ZOLPIDEM_CHANGE = {
    "op": "UPDATE",
    "rule_id": "jp-psychotropic-zolpidem:zolpidem",
    "field": "value",
    "old": 300,
    "new": 150,
    "effective_from": "2027-01-01",
    "source_id": "ncd-psychotropic-limits",
    "source_url": LIMITS_URL,
    "source_quote": "Zolpidem 150mg",
}


def check_result_run(**fields) -> dict:
    return {
        "purpose": "operation",
        "input": {"kind": "check_result", "check_result": {**CHECK_RESULT, **fields}},
    }


def test_a_check_result_goes_through_delta_v2_on_the_backend(
    tmp_path, repo_with_capabilities, store
):
    """값이 바뀐 점검 결과가 승인 가능한 실제 BE DATA 수정안까지 간다(#325).

    점검 결과의 시행일(2027-01-01)은 근거 출처 문서의 업데이트 일자로 덮어쓰고, 시행일은 승인을
    막지 않는다. 고른 시행일과 근거는 항목별 처리 결과, 수정안, 변경 보고서에 남는다.
    """
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    client = client_for(tmp_path, root, store, sandbox)
    alert = {"type": "FETCH_FAILED", "source_id": "ncd-application-en", "detail": "HTTP 503"}
    body = check_result_run(changes=[ZOLPIDEM_CHANGE], source_alerts=[alert])
    started = client.post("/runs", json=body, headers=HEADERS)
    assert started.status_code == 202, started.json()
    run, proposal, report = results(client, started.json()["run_id"])
    assert errors("maintenance-run", run) == []
    assert errors("change-proposal", proposal) == []
    assert (run["target"], run["result"], run["base_commit"]) == ("backend", "VALIDATED", base)
    assert run["approvable"] is True and len(sandbox.calls) == 1
    items = {item["id"]: item for item in run["delta_results"]}
    zolpidem = items["UPDATE-jp-psychotropic-zolpidem"]
    assert (zolpidem["status"], zolpidem["route"]) == ("VALIDATED", "DATA")
    assert zolpidem["target_rule_id"] == "jp-psychotropic-zolpidem"
    effective = zolpidem["effective_date"]
    assert (effective["date"], effective["status"]) == (
        COLLECTED_AT[:10],
        "SNAPSHOT_COLLECTED_DATE",
    )
    assert "ncd-psychotropics-list" in effective["reason"]
    assert "HTTP 503" in items["check_result/source_alerts/0"]["reasons"][0]
    # 승인 화면 자료: 수정안의 Delta v2와 항목별 처리 결과에 시행일과 근거가 있다
    (delta,) = proposal["regulation_deltas"]
    assert delta["effectiveDate"] == COLLECTED_AT[:10]
    assert delta["effectiveDateReason"] == effective["reason"]
    assert list(proposal["files"]) == [ZOLPIDEM]
    (detail,) = [i for i in proposal["delta_results"] if i["id"] == zolpidem["id"]]
    assert '"maximum": 150' in detail["diff"] and detail["effective_date"] == effective
    assert f"{COLLECTED_AT[:10]} (수집 시점)" in report


@pytest.mark.parametrize(
    ("reachable", "effective", "status"),
    [(True, None, "VALIDATED"), (True, "2999-01-01", "ESCALATED"), (False, None, None)],
)
def test_a_check_result_also_records_delta_v3(
    tmp_path, repo_with_capabilities, store, reachable, effective, status
):
    """현재 정책을 읽을 수 있으면 3.0.0 기록을 남기고, 못 읽어도 v2 결과는 그대로다(#500)."""
    root, _ = repo_with_capabilities

    class Verifying(Sandbox):
        def verify_policy_delta(self, files, policy, delta):
            return {"ok": True, "changed": []}

    def current_policy():
        if not reachable:
            raise httpx.ConnectError("연결 실패")
        return {"stateHash": "c" * 64, "groups": [], "regulations": []}

    harness = BackendHarness(
        Verifying(), store, root, log=lambda _: None, current_policy=current_policy
    )
    state, _ = harness.propose(
        "점검",
        run_id="r",
        purpose="operation",
        check_result={
            **CHECK_RESULT,
            "changes": [{**ZOLPIDEM_CHANGE, "effective_from": effective}],
        },
    )
    assert state.status == "VALIDATED"
    if not reachable:
        assert "delta-v3.json" not in state.logs
        assert any("Delta 3.0.0" in note for note in state.notes)
        return
    (item,) = json.loads(state.logs["delta-v3.json"])["items"]
    write_outputs(state, tmp_path / "out", patch="")
    proposal = json.loads((tmp_path / "out" / state.run_id / "proposal.json").read_text())
    assert proposal["delta_v3"]["items"] == [item]
    assert errors("change-proposal", proposal) == []
    assert item["status"] == status
    assert item["delta"]["targetId"] == "jp-psychotropic-zolpidem"


def test_the_code_path_on_the_backend_ends_with_people(tmp_path, repo_with_capabilities, store):
    """실제 BE 대상의 CODE 경로(판정 엔진에 없는 규칙 유형)는 사람 확인 필요로 끝난다."""
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    client = client_for(tmp_path, root, store, sandbox)
    new_condition = {
        "op": "ADD",
        "rule": {
            "rule_id": "JP-IMPORT-testamine-stay",
            "country": "JP",
            "direction": "IMPORT",
            "ingredient_inn": "testamine",
            "condition_type": "stay_days_limit",  # 판정 엔진에 없는 규칙 유형(시험용)
            "value": 30,
            "unit": "days",
            "verdict_if_triggered": "APPROVAL_REQUIRED",
            "effective_from": "2027-04-01",
        },
        "source_id": "ncd-psychotropic-limits",
        "source_url": LIMITS_URL,
        "source_quote": "Zolpidem 150mg",
    }
    run_id = client.post(
        "/runs", json=check_result_run(changes=[new_condition]), headers=HEADERS
    ).json()["run_id"]
    run, _, _ = results(client, run_id)
    assert run["result"] == "ESCALATED"
    (item,) = run["delta_results"]
    assert (item["id"], item["status"], item["route"]) == (
        "check_result/changes/0",
        "ESCALATED",
        "CODE",
    )
    assert "CODE 경로" in item["reasons"][0]
    # Delta v2 ADD도 판정 엔진에 없는 ruleType이면 적용하지 않는다
    candidate = {
        "direction": "IMPORT",
        "effectiveFrom": "2027-04-01",
        "effectiveTo": None,
        "target": {"type": "INGREDIENTS", "ingredients": ["testamine"]},
        "ruleType": "stay_days_limit",
        "parameters": {"maxDays": 30},
        "evidence": [{"sourceId": "ncd-psychotropic-limits", "locator": "row:zolpidem"}],
    }
    delta = approvable(
        store,
        base,
        op="ADD",
        targetRuleId="jp-testamine-stay",
        beforeRuleRef=None,
        proposedChanges=[{"path": "", "before": None, "after": candidate}],
    )
    run_id = client.post("/runs", json=operation(delta), headers=HEADERS).json()["run_id"]
    run, _, _ = results(client, run_id)
    assert run["result"] == "ESCALATED"
    assert run["delta_results"][0]["route"] == "CODE"
    assert sandbox.calls == []


# 운영 요청과 시연 요청 --------------------------------------------------------------------
def test_operation_requests_that_point_at_the_demo_target_fail(tmp_path, repo, store):
    root, base = repo
    client = client_for(tmp_path, root, store, Sandbox())
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    scenario = {"input": {"kind": "scenario", "scenario_id": "S1"}}
    bad = [
        {**scenario, "purpose": "operation"},  # 시험 시나리오는 운영 요청이 될 수 없다
        {**scenario, "purpose": "operation", "target": "backend"},
        {**check_result_run(), "target": "demo"},  # 운영 요청이 데모 대상을 가리킨다
        {**scenario, "target": "backend"},  # 시험 시나리오는 데모 대상에서만
        {"target": "demo", "input": {"kind": "deltas_v2", "deltas": [delta]}},
        operation(delta, {**delta}),  # Delta v2 ID가 겹친다
    ]
    for body in bad:
        response = client.post("/runs", json=body, headers=HEADERS)
        assert response.status_code == 422, (body, response.json())
    assert "target" in str(client.post("/runs", json=bad[2], headers=HEADERS).json()["errors"])
    # 실행 API를 거치지 않은 요청도 실행 프로세스가 실패로 끝낸다
    folder = tmp_path / "direct"
    folder.mkdir()
    (folder / "request.json").write_text(json.dumps(bad[2]), encoding="utf-8")
    worker.run(folder)
    result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
    assert result["status"] == "ERROR" and "운영 요청" in result["error"]


def test_a_demo_request_on_the_backend_is_never_approvable(tmp_path, repo_with_capabilities, store):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox())
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    body = {"input": {"kind": "deltas_v2", "deltas": [delta]}}  # 요청 종류가 없으면 시연 요청
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    assert (run["purpose"], run["target"]) == ("demo", "backend")
    assert (run["result"], run["approvable"], proposal["approvable"]) == ("VALIDATED", False, False)
    assert any("시연 요청" in note for note in proposal["notes"])


# 실제 저장소 사본 검증(이미지가 있을 때만) --------------------------------------------------
# 이미지가 없거나 오래되면 건너뛴다(conftest.py). CI의 runner 이미지 job은 건너뛰지 않고 실패한다.
repo_runner = pytest.mark.repo_runner


@repo_runner
def test_a_real_operation_run_validates_on_the_repo_runner(tmp_path, store):
    head = git(REPO, "rev-parse", "HEAD")
    delta = update(
        store,
        head,
        "jp-cannabinoid-review",
        ("/target/ingredients", ["dronabinol", "nabiximols"], ["dronabinol"]),
    )
    harness = BackendHarness(RepoRunner(), store, REPO, log=lambda _: None)
    state, patch = harness.propose("실제 BE", run_id="real", purpose="operation", deltas=[delta])
    assert (state.status, state.approvable) == ("VALIDATED", True), state.delta_results
    assert state.validation["policy_load"]["ok"]
    assert state.base_commit == head and patch.startswith("diff --git")


# 걸러진 구간의 확인용 표본(#369) ---------------------------------------------------------------
def test_a_rule_type_the_base_commit_lacks_is_recorded_as_code_and_left_to_people(
    tmp_path, repo_with_capabilities, store
):
    """기준 커밋에 없는 규칙 유형은 CODE로 기록하고 사람에게 남긴다."""
    root, _ = repo_with_capabilities
    harness = BackendHarness(Sandbox(), store, root, log=lambda _: None)
    needs_new_type = {
        "type": "NEW_CONDITION_TYPE",
        "reason": "LLM_NEW_CONDITION",
        "source_id": "ncd-application-en",
        "source_url": "https://example.org/new-type",
        "checks": {"quote_found": True},
        "llm": {"quote": "within 3 months", "summary_ko": "진단서 발행 기한"},
    }
    report = {**CHECK_RESULT, "needs_review": [needs_new_type]}
    state, _ = harness.propose(
        "점검", run_id="run-413", purpose="operation", collect=lambda _: (report, [])
    )
    [item] = state.delta_results
    assert (item["status"], item["route"]) == ("ESCALATED", "CODE")
    assert any("진단서 발행 기한" in reason for reason in item["reasons"])
    assert state.approvable is False


def _dismissed(n: int) -> list[dict]:
    return [
        {
            "source_id": "ncd-application-en",
            "source_url": f"https://example.org/{i}",
            "checks": {"quote_found": True},
            "llm": {"quote": f"인용 {i}", "summary_ko": f"요약 {i}"},
        }
        for i in range(n)
    ]


def _collected_run(root, store, sandbox, monkeypatch, size: str) -> tuple[dict, list[dict]]:
    monkeypatch.setenv("AI_DISMISSED_SAMPLE_SIZE", size)
    harness = BackendHarness(sandbox, store, root, log=lambda _: None)
    seen = {}

    def collect(policy_root):
        report = {**CHECK_RESULT, "llm_dismissed": _dismissed(5)}
        seen["report"] = report
        return report, []

    state, _ = harness.propose("점검", run_id="run-369", purpose="operation", collect=collect)
    return state, seen["report"]["llm_dismissed"]


def test_dismissed_samples_do_not_change_the_run_result(
    tmp_path, repo_with_capabilities, store, monkeypatch
):
    root, _ = repo_with_capabilities
    with_samples, items = _collected_run(root, store, Sandbox(), monkeypatch, "3")
    without, plain = _collected_run(root, store, Sandbox(), monkeypatch, "0")
    assert sum(1 for item in items if item.get("sample")) == 3
    assert not any("sample" in item for item in plain)
    assert (with_samples.status, with_samples.approvable) == (without.status, without.approvable)
    assert with_samples.delta_results == without.delta_results
    assert len(with_samples.delta_results) == 5  # 걸러진 구간은 표본이어도 NO_CHANGE 5건 그대로
    assert {r["status"] for r in with_samples.delta_results} == {"NO_CHANGE"}


@pytest.mark.parametrize("size", ["-1", "abc", "1.5"])
def test_a_malformed_sample_size_fails_before_collecting(
    tmp_path, repo_with_capabilities, store, monkeypatch, size
):
    """잘못된 표본 크기는 수집과 모델 호출이 끝난 뒤가 아니라 시작 전에 실행 오류로 거절한다."""
    root, _ = repo_with_capabilities
    monkeypatch.setenv("AI_DISMISSED_SAMPLE_SIZE", size)
    harness = BackendHarness(Sandbox(), store, root, log=lambda _: None)
    collected = []

    def collect(policy_root):
        collected.append(True)
        return {**CHECK_RESULT, "llm_dismissed": _dismissed(2)}, []

    with pytest.raises(RunError, match="AI_DISMISSED_SAMPLE_SIZE"):
        harness.propose("점검", run_id="run-369", purpose="operation", collect=collect)
    assert collected == []  # 수집하는 비용을 쓰기 전에 거절했다


# 실행 비용: 이 실행이 부른 모델의 사용량 -----------------------------------------------------
# 점검기의 모델 사용량(`LlmUsage.as_dict`, 시험용 값). 2026-12-09 보관본 재생 실행의 꼴이다
CHECKER_USAGE = {
    "requests": 1,
    "cached": 0,
    "prompt_tokens": 2713,
    "completion_tokens": 11097,
    "reasoning_tokens": 0,
    "models": {"nvidia/nemotron-3.5-super-vl-120b-a12b": 1},
    "failures": [],
    "providers": {"nvidia": 1},
    "estimated_cost_usd": 0.0,
    "max_cost_usd": 1.0,
    "cost_limit_reached": False,
    "requests_left_today": {"nvidia": 299},
}
OFFICIAL_SOURCES = {"purpose": "operation", "input": {"kind": "official_sources"}}


def collector_of(report: dict):
    """공식 출처 수집·점검 대역: 정해 둔 점검 결과를 낸다(비교한 원문 스냅샷은 없다)."""

    def make_collector(sources, options, emit, resources):
        return lambda policy_root: (report, [])

    return make_collector


def test_a_run_reports_the_model_usage_of_its_source_check(tmp_path, repo_with_capabilities, store):
    """공식 출처 점검이 부른 모델의 사용량이 수정안과 변경 보고서의 비용에 남는다.

    2026-12-09 보관본 재생 실행은 logs/check-result.json에 모델 요청 1회가 있는데 수정안에는
    `llm_usage: null`을, 변경 보고서에는 '모델 요청 0회(토큰 0+0)'를 남겼다.
    """
    root, _ = repo_with_capabilities
    checked = {**CHECK_RESULT, "changes": [ZOLPIDEM_CHANGE], "llm_usage": CHECKER_USAGE}
    makers = {"make_collector": collector_of(checked)}
    client = client_for(tmp_path, root, store, Sandbox(), **makers)
    run_id = client.post("/runs", json=OFFICIAL_SOURCES, headers=HEADERS).json()["run_id"]
    run, proposal, report = results(client, run_id)
    assert (run["status"], run["result"]) == ("DONE", "VALIDATED")
    assert errors("change-proposal", proposal) == []
    log = tmp_path / "runs" / run_id / run_id / "logs" / "check-result.json"
    assert proposal["llm_usage"] == json.loads(log.read_text("utf-8"))["llm_usage"]
    assert proposal["llm_usage"] == CHECKER_USAGE
    assert "- 비용: 모델 요청 1회(토큰 2713+11097), 샌드박스 검증 1회," in report


@pytest.mark.parametrize(
    "body, checked",
    [
        # 입력으로 받은 점검 결과의 사용량은 그 점검의 비용이다(이 실행은 모델을 부르지 않았다)
        (check_result_run(changes=[ZOLPIDEM_CHANGE], llm_usage=CHECKER_USAGE), None),
        # LLM 없이 한 공식 출처 점검: 점검 결과의 llm_usage가 null이다
        (OFFICIAL_SOURCES, {**CHECK_RESULT, "changes": [ZOLPIDEM_CHANGE], "llm_usage": None}),
    ],
    ids=["check-result-input", "source-check-without-llm"],
)
def test_a_run_without_model_calls_reports_zero_model_requests(
    tmp_path, repo_with_capabilities, store, body, checked
):
    root, _ = repo_with_capabilities
    makers = {"make_collector": collector_of(checked)} if checked else {}
    client = client_for(tmp_path, root, store, Sandbox(), **makers)
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, proposal, report = results(client, run_id)
    assert (run["status"], run["result"]) == ("DONE", "VALIDATED")
    assert errors("change-proposal", proposal) == [] and proposal["llm_usage"] is None
    assert "- 비용: 모델 요청 0회(토큰 0+0), 샌드박스 검증 1회," in report


# 재검증(#190): 기준 커밋이 바뀐 수정안의 같은 diff를 새 기준에 적용해 모델 없이 검증한다 ------
def revalidation(patch, base, **fields) -> dict:
    return {
        "purpose": "operation",
        "input": {"kind": "revalidation", "patch": patch},
        "base_commit": base,
        **fields,
    }


def first_proposal(client, store, base) -> str:
    """zolpidem 상한을 150으로 낮추는 수정안을 만들어 그 diff를 돌려준다."""
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    run_id = client.post("/runs", json=operation(delta), headers=HEADERS).json()["run_id"]
    return client.get(f"/runs/{run_id}/diff", headers=HEADERS).text


def commit_other_change(root, path=PRESCRIPTION_DAYS, value=21) -> str:
    data = json.loads((root / path).read_text(encoding="utf-8"))
    data["parameters"]["maxDays"] = value
    (root / path).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    git(root, "commit", "-q", "-am", "later")
    return git(root, "rev-parse", "HEAD")


def test_revalidation_applies_the_same_diff_to_the_new_base_without_a_model(
    tmp_path, repo_with_capabilities, store, monkeypatch
):
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    patch = first_proposal(client_for(tmp_path, root, store, sandbox), store, base)
    new_base = commit_other_change(root)  # 다른 파일이 바뀌어 기준 커밋이 달라졌다
    model_calls = []

    def no_model(*args, **kwargs):  # 모델(연구·수집·LLM 클라이언트)을 만들거나 부르면 기록한다
        model_calls.append(args)
        raise AssertionError("재검증은 모델을 부르지 않는다")

    monkeypatch.setattr(worker, "build_llm_client", no_model)
    client = client_for(
        tmp_path / "second", root, store, sandbox, make_research=no_model, make_collector=no_model
    )
    proposal_hash = hashlib.sha256(patch.encode()).hexdigest()
    body = revalidation(patch, new_base)
    body["input"]["proposal_hash"] = proposal_hash
    sandbox.calls.clear()
    run_id = client.post("/runs", json=body, headers=HEADERS).json()["run_id"]
    run, proposal, report = results(client, run_id)
    assert errors("maintenance-run", run) == [] and errors("change-proposal", proposal) == []
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "VALIDATED", True)
    assert run["input_kind"] == "revalidation" and run["base_commit"] == new_base
    assert model_calls == [] and proposal["llm_usage"] is None
    assert proposal["base_commit"] == new_base and base != new_base
    assert list(proposal["files"]) == [ZOLPIDEM] and len(sandbox.calls) == 1
    checked, _ = sandbox.calls[0]
    assert json.loads(checked[ZOLPIDEM])["parameters"]["maximum"] == 150
    assert json.loads(checked[PRESCRIPTION_DAYS])["parameters"]["maxDays"] == 21  # 새 기준 위에서
    # 승인자가 본 변경과 같다: 바뀐 파일과 값이 같고, 새 수정안 해시는 새 diff의 해시다
    new_patch = client.get(f"/runs/{run_id}/diff", headers=HEADERS).text
    assert proposal["proposal_hash"] == hashlib.sha256(new_patch.encode()).hexdigest()
    assert '-    "maximum": 300' in new_patch and '+    "maximum": 150' in new_patch
    assert "재검증" in report


def test_revalidation_fails_when_the_new_base_validation_fails(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox())
    patch = first_proposal(client, store, base)
    new_base = commit_other_change(root)
    failing = client_for(tmp_path / "again", root, store, Sandbox(fail_paths=[ZOLPIDEM]))
    run_id = failing.post("/runs", json=revalidation(patch, new_base), headers=HEADERS)
    run, proposal, _ = results(failing, run_id.json()["run_id"])
    assert (run["result"], run["approvable"]) == ("FAILED", False)
    assert proposal is not None and proposal["status"] == "FAILED"


def test_revalidation_that_does_not_apply_ends_as_escalated_with_the_conflicting_file(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    client = client_for(tmp_path, root, store, sandbox)
    patch = first_proposal(client, store, base)
    data = json.loads((root / ZOLPIDEM).read_text(encoding="utf-8"))
    data["parameters"]["maximum"] = 200  # 같은 줄이 다른 값으로 바뀌었다
    (root / ZOLPIDEM).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    git(root, "commit", "-q", "-am", "conflict")
    new_base = git(root, "rev-parse", "HEAD")
    sandbox.calls.clear()
    run_id = client.post("/runs", json=revalidation(patch, new_base), headers=HEADERS)
    run, proposal, report = results(client, run_id.json()["run_id"])
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "ESCALATED", False)
    assert run["base_commit"] == new_base and proposal is None and sandbox.calls == []
    [item] = run["delta_results"]
    assert item["status"] == "ESCALATED" and ZOLPIDEM in " ".join(item["reasons"])
    assert "충돌한 파일" in item["reasons"][0] and "새 기준 커밋" in item["reasons"][0]
    assert ZOLPIDEM in report
    # BE는 새 실행을 시작할 수 있다(앞 실행이 끝났다)
    retry = update(store, new_base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 200, 150))
    assert client.post("/runs", json=operation(retry), headers=HEADERS).status_code == 202


@pytest.mark.parametrize(
    ("patch", "message"),
    [
        ("diff --git a/be/src/x.ts b/be/src/x.ts\n--- a/be/src/x.ts\n+++ b/be/src/x.ts\n", "밖을"),
        ("not a diff", "찾지 못했다"),
    ],
    ids=["outside-policy-data", "no-files"],
)
def test_revalidation_rejects_a_diff_that_is_not_a_policy_data_change(
    tmp_path, repo_with_capabilities, store, patch, message
):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox())
    run_id = client.post("/runs", json=revalidation(patch, base), headers=HEADERS)
    run, proposal, _ = results(client, run_id.json()["run_id"])
    assert run["status"] == "ERROR" and message in run["error"] and proposal is None


def test_revalidation_keeps_the_previous_diff_hash_in_the_report(
    tmp_path, repo_with_capabilities, store
):
    """새 수정안이 어느 이전 diff를 다시 검증한 것인지 보고서로 이어 볼 수 있다."""
    root, base = repo_with_capabilities
    sandbox = Sandbox()
    patch = first_proposal(client_for(tmp_path, root, store, sandbox), store, base)
    new_base = commit_other_change(root)
    client = client_for(tmp_path / "second", root, store, sandbox)
    run_id = client.post("/runs", json=revalidation(patch, new_base), headers=HEADERS).json()[
        "run_id"
    ]
    _, _, report = results(client, run_id)
    assert hashlib.sha256(patch.encode()).hexdigest() in report


def test_revalidation_rejects_a_base_commit_outside_the_service_history(
    tmp_path, repo_with_capabilities, store
):
    """서비스가 체크아웃한 이력에 없는 커밋(다른 브랜치·포크)은 기준으로 삼지 않는다."""
    root, base = repo_with_capabilities
    patch = first_proposal(client_for(tmp_path, root, store, Sandbox()), store, base)
    trunk = git(root, "rev-parse", "--abbrev-ref", "HEAD")
    git(root, "switch", "-q", "-c", "elsewhere")
    stray = commit_other_change(root)
    git(root, "switch", "-q", trunk)
    client = client_for(tmp_path / "second", root, store, Sandbox())
    run_id = client.post("/runs", json=revalidation(patch, stray), headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    assert run["status"] == "ERROR" and "이력에 있어야" in run["error"] and proposal is None


def test_revalidation_requests_are_checked_before_starting(tmp_path, repo_with_capabilities, store):
    root, base = repo_with_capabilities
    client = client_for(tmp_path, root, store, Sandbox())
    patch = first_proposal(client, store, base)
    post = lambda body: client.post("/runs", json=body, headers=HEADERS)  # noqa: E731
    no_base = {"purpose": "operation", "input": {"kind": "revalidation", "patch": patch}}
    assert post(no_base).status_code == 422  # 새 기준 커밋이 없다
    assert post({**no_base, "base_commit": None}).status_code == 422
    assert post({"input": {"kind": "revalidation"}, "base_commit": base}).status_code == 422
    wrong_hash = revalidation(patch, base)
    wrong_hash["input"]["proposal_hash"] = "0" * 64
    mismatch = post(wrong_hash)
    assert mismatch.status_code == 422 and "proposal_hash" in str(mismatch.json())
    with_research = post(revalidation(patch, base, options={"research": True}))
    assert with_research.status_code == 422 and "모델을 부르지 않아" in str(with_research.json())
    demo = post(revalidation(patch, base, target="demo", purpose="demo"))
    assert demo.status_code == 422 and "target" in str(demo.json()["errors"])
