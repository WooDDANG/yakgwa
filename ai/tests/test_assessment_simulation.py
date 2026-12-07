"""격리 판정 실행(#323): 실제 BE 판단 엔진을 MySQL 없이 샌드박스에서 돌려 기준·후보 판정을 비교한다.

샌드박스(RepoRunner.assess)는 대역(FakeAssessor)으로 바꿔 판정 실행기의 연결을 확인한다. 실제 저장소
검증 이미지(yakgwa-repo-runner)가 있으면 실제 BE 판단 엔진으로도 판정한다(CI에서는 `AI repo runner`
job이 이미지를 빌드해 돌린다). 판정이 MySQL에 적재한 정책 버전의 판정과 같음은 BE 시험
`be/tests/policy-simulation-mysql.test.ts`가 확인한다.
"""

import json

import pytest
from test_api import HEADERS
from test_backend_run import Sandbox, client_for, operation, results
from test_contracts import errors
from test_delta_apply import ZOLPIDEM, regulation, update
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_delta_apply import repo_with_capabilities as repo_with_capabilities  # noqa: F401
from test_delta_apply import store as store  # noqa: F401 - pytest fixture
from test_research_tools import FIXTURE, _ok

from patcher.backend import BackendHarness
from patcher.runner import SIMULATE_ENTRY, RepoRunner, SimulationError, repo_snapshot
from patcher.simulation import (
    RepoSimulator,
    impact_rows,
    representative_fixtures,
    to_engine_fixture,
)
from researcher.tools import ResearchContext, call_tool

ENGINE = {SIMULATE_ENTRY: b"// entry", "be/package.json": b"{}"}
DAYS = "data/policies/regulations/JP/jp-days.json"


@pytest.fixture
def ctx(repo_with_capabilities, store) -> ResearchContext:
    root, base = repo_with_capabilities
    return ResearchContext(base, repo_root=root, store=store)


def verdict(status: str, rules: dict | None = None) -> dict:
    return {
        "status": status,
        "medications": [{"medicationId": "197900575", "status": status, "rules": rules or {}}],
        "questions": [],
    }


class FakeAssessor:
    """RepoRunner.assess 대역: 받은 사본을 남기고 판정 함수(policies → 상태)로 판정한다."""

    def __init__(self, decide=None, problem=None, report=None):
        self.decide = decide or (lambda files, fixture: "NO_RESTRICTION_FOUND")
        self.why = problem
        self.report = report
        self.calls: list[tuple[dict, list]] = []

    def problem(self):
        return self.why

    def assess(self, files, fixtures):
        self.calls.append((files, fixtures))
        if self.report is not None:
            return self.report
        results = [
            {"fixtureId": f["id"], "verdict": verdict(self.decide(files, f), {"r": "x"})}
            for f in fixtures
        ]
        return {"ok": True, "results": results}


# ---- 합성 입력 변환과 실행기 ------------------------------------------------------------


def test_tool_fixtures_become_engine_fixtures():
    fixture = {
        "id": "f1",
        "destination": "JP",
        "medications": [
            {"medicationId": "197900575", "quantity": 30, "quantityUnit": "tablet"},
            {"medicationId": "200200234"},
        ],
        "answers": [
            {"questionId": "medication.dailyDose:197900575", "value": 2},
            {"questionId": "trip.entryDate", "value": "2026-12-20"},
            {"questionId": "medication.dailyDose:200200234", "value": None},
        ],
    }
    assert to_engine_fixture(fixture) == {
        "id": "f1",
        "destination": "JP",
        "medications": [
            {"medicationId": "197900575", "quantity": 30, "unit": "tablet"},
            {"medicationId": "200200234"},
        ],
        "answers": [
            {"questionId": "medication.dailyDose:197900575", "value": {"amount": 2}},
            {"questionId": "trip.entryDate", "value": "2026-12-20"},
            {"questionId": "medication.dailyDose:200200234", "dontKnow": True},
        ],
    }


def test_the_simulator_runs_base_engine_code_with_only_the_given_policies():
    assessor = FakeAssessor()
    engine = {**ENGINE, "data/policies/regulations/JP/old.json": b"{}"}
    simulator = RepoSimulator(assessor, engine)
    out = simulator.simulate({DAYS: b"{}", "contracts/x.json": b"{}"}, [FIXTURE])
    assert out == [{"fixtureId": "otc-60", "verdict": verdict("NO_RESTRICTION_FOUND", {"r": "x"})}]
    files, fixtures = assessor.calls[0]
    # 판단 엔진은 기준 커밋 사본의 것, 정책 원본은 준 것만(지운 규정은 빠진다)
    assert sorted(files) == sorted([*ENGINE, DAYS])
    assert fixtures == [to_engine_fixture(FIXTURE)]


def test_a_policy_that_fails_to_load_fails_every_fixture():
    report = {"ok": False, "errors": ["regulations/JP/jp-days.json: JSON 해석 실패"]}
    simulator = RepoSimulator(FakeAssessor(report=report), ENGINE)
    out = simulator.simulate({DAYS: b"{"}, [FIXTURE, {**FIXTURE, "id": "two"}])
    assert [row["fixtureId"] for row in out] == ["otc-60", "two"]
    assert all(row["verdict"] is None for row in out)
    assert out[0]["error"] == "정책 원본 검증 실패: regulations/JP/jp-days.json: JSON 해석 실패"


def test_results_that_do_not_match_the_fixtures_are_a_simulation_error():
    simulator = RepoSimulator(FakeAssessor(report={"ok": True, "results": []}), ENGINE)
    with pytest.raises(SimulationError):
        simulator.simulate({}, [FIXTURE])


# ---- simulate_assessment 도구 -----------------------------------------------------------


def _zolpidem_status(files, fixture):
    maximum = json.loads(files[ZOLPIDEM])["parameters"]["maximum"]
    return "APPROVAL_REQUIRED" if maximum < 300 else "NO_RESTRICTION_FOUND"


def test_the_tool_returns_the_verdict_difference_from_the_simulator(ctx):
    ctx.simulator = RepoSimulator(FakeAssessor(_zolpidem_status), ENGINE)
    candidate = regulation(ctx.repo_root, ZOLPIDEM)
    candidate["parameters"]["maximum"] = 150
    args = {"fixtures": [FIXTURE], "candidateFiles": [{"path": ZOLPIDEM, "content": candidate}]}
    out = _ok(call_tool(ctx, "simulate_assessment", args))
    assert out["status"] == "COMPARED"
    [row] = out["results"]
    assert row["base"]["verdict"]["status"] == "NO_RESTRICTION_FOUND"
    assert row["candidate"]["verdict"]["status"] == "APPROVAL_REQUIRED"
    assert row["changed"] is True


def test_a_runner_failure_makes_the_tool_unavailable(ctx):
    class Broken(FakeAssessor):
        def assess(self, files, fixtures):
            raise SimulationError("컨테이너 오류(125)")

    ctx.simulator = RepoSimulator(Broken(), ENGINE)
    out = _ok(call_tool(ctx, "simulate_assessment", {"fixtures": [FIXTURE]}))
    assert out["status"] == "UNAVAILABLE" and out["results"] == []
    assert "컨테이너 오류(125)" in out["reason"]


def test_the_runner_refuses_a_copy_without_the_entry_point_or_with_protected_paths(tmp_path):
    runner = RepoRunner(docker=str(tmp_path / "no-docker"))
    with pytest.raises(SimulationError, match="진입점"):
        runner.assess({"be/package.json": b"{}"}, [])
    with pytest.raises(SimulationError, match="보호 경로"):
        runner.assess({**ENGINE, "be/.env": b"KEY=1"}, [])
    assert runner.runs == 0  # 컨테이너를 띄우지 않았다


# ---- 수정안 검증의 대표 입력 판정 비교 ---------------------------------------------------


def test_representative_fixtures_cover_reviewed_items_in_changed_countries():
    item = {"productName": "가상 정제", "ingredients": [{"basisUnit": "tablet"}]}
    base = {
        "data/policies/medications/123456789.json": json.dumps(item).encode(),
        "data/policies/medications/987654321.json": b"{",  # 형식이 틀린 품목은 쓰지 않는다
        "data/policies/regulations/JP/a.json": b"{}",
        "data/policies/regulations/TH/b.json": b"{}",
    }
    fixtures, labels = representative_fixtures(base, base, {"data/policies/regulations/JP/a.json"})
    assert [f["id"] for f in fixtures] == ["JP-123456789-30", "JP-123456789-120"]
    assert fixtures[0]["medications"] == [
        {"medicationId": "123456789", "quantity": 30, "unit": "tablet"}
    ]
    assert labels["JP-123456789-120"] == "가상 정제 120tablet, JP"
    # 규정을 바꾸지 않은 수정안은 모든 나라로 판정한다
    fixtures, _ = representative_fixtures(base, base, {"data/policies/sources/x.json"})
    assert {f["destination"] for f in fixtures} == {"JP", "TH"}


def test_impact_rows_mark_changed_and_looser_verdicts():
    before = [
        {"fixtureId": "a", "verdict": verdict("APPROVAL_REQUIRED")},
        {"fixtureId": "b", "verdict": verdict("NO_RESTRICTION_FOUND")},
        {"fixtureId": "c", "verdict": verdict("UNKNOWN")},
    ]
    after = [
        {"fixtureId": "a", "verdict": verdict("NO_RESTRICTION_FOUND", {"jp-x": "N"})},
        {"fixtureId": "b", "verdict": verdict("APPROVAL_REQUIRED")},
        {"fixtureId": "c", "verdict": None, "error": "정책 원본 검증 실패"},
    ]
    rows = impact_rows(before, after, {"a": "가"})
    assert [(r["id"], r["before"], r["after"], r["changed"], r["looser"]) for r in rows] == [
        ("a", "APPROVAL_REQUIRED", "NO_RESTRICTION_FOUND", True, True),
        ("b", "NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED", True, False),
        ("c", "UNKNOWN", None, True, False),
    ]
    assert rows[0]["label_ko"] == "가" and rows[0]["rules_after"] == ["jp-x"]


def test_a_validated_proposal_can_compare_representative_verdicts(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    assessor = FakeAssessor(_zolpidem_status)
    harness = BackendHarness(
        Sandbox(),
        store,
        root,
        log=lambda _: None,
        simulator_for=lambda snapshot: RepoSimulator(assessor, snapshot),
    )
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    state, _ = harness.propose(
        "판정 비교", run_id="r", purpose="operation", deltas=[delta], assessment_impact=True
    )
    assert state.status == "VALIDATED"
    medications = sorted(p for p in repo_snapshot(root, base) if "/medications/" in p)
    assert len(state.impact) == 2 * len(medications) > 0
    assert all(row["changed"] and not row["looser"] for row in state.impact)
    assert {(row["before"], row["after"]) for row in state.impact} == {
        ("NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED")
    }
    # 기준 정책과 수정안 정책으로 한 번씩 판정했다
    [(before, _), (after, _)] = assessor.calls
    assert json.loads(before[ZOLPIDEM])["parameters"]["maximum"] == 300
    assert json.loads(after[ZOLPIDEM])["parameters"]["maximum"] == 150


def test_the_comparison_is_off_by_default_and_reports_why_it_could_not_run(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    missing = FakeAssessor(problem="검증 이미지 yakgwa-repo-runner:0.1가 없다")
    harness = BackendHarness(
        Sandbox(),
        store,
        root,
        log=lambda _: None,
        simulator_for=lambda snapshot: RepoSimulator(missing, snapshot),
    )
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    state, _ = harness.propose("끔", run_id="off", purpose="operation", deltas=[delta])
    assert state.impact == [] and missing.calls == []
    state, _ = harness.propose(
        "이미지 없음", run_id="on", purpose="operation", deltas=[delta], assessment_impact=True
    )
    assert state.status == "VALIDATED" and state.impact == []
    assert any("yakgwa-repo-runner:0.1가 없다" in note for note in state.notes)


def test_the_run_api_accepts_the_option_and_reports_the_impact(
    tmp_path, repo_with_capabilities, store, monkeypatch
):
    root, base = repo_with_capabilities
    assessor = FakeAssessor(_zolpidem_status)
    original = BackendHarness.__init__

    def with_simulator(self, *args, **kwargs):
        kwargs.setdefault("simulator_for", lambda snapshot: RepoSimulator(assessor, snapshot))
        original(self, *args, **kwargs)

    monkeypatch.setattr(BackendHarness, "__init__", with_simulator)
    client = client_for(tmp_path, root, store, Sandbox())
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    request = operation(delta, options={"assessment_impact": True})
    assert errors("patch-request", request) == []
    run = client.post("/runs", json=request, headers=HEADERS)
    assert run.status_code == 202
    run, proposal, report = results(client, run.json()["run_id"])
    assert run["result"] == "VALIDATED"
    assert errors("change-proposal", proposal) == []
    assert proposal["impact"] and all(row["changed"] for row in proposal["impact"])
    assert "## 대표 입력의 판정 변화(Shadow Impact Diff)" in report


# ---- 실제 BE 판단 엔진(검증 이미지가 있을 때만) ------------------------------------------

# 이미지가 없거나 오래되면 건너뛴다(conftest.py). CI의 runner 이미지 job은 건너뛰지 않고 실패한다.
repo_runner = pytest.mark.repo_runner


@repo_runner
def test_the_real_engine_compares_base_and_candidate_policies():
    snapshot = repo_snapshot()
    if SIMULATE_ENTRY not in snapshot:
        pytest.skip("기준 커밋에 격리 판정 진입점이 없다")
    simulator = RepoSimulator(RepoRunner(), snapshot)
    policies = {p: c for p, c in snapshot.items() if p.startswith("data/policies/")}
    code = next(
        p.removeprefix("data/policies/medications/").removesuffix(".json")
        for p in sorted(policies)
        if p.startswith("data/policies/medications/")
    )
    fixtures = [
        {
            "id": "base",
            "destination": "JP",
            "medications": [{"medicationId": code, "quantity": 30, "unit": "tablet"}],
        },
        {"id": "unknown", "destination": "JP", "medications": [{"medicationId": "000000000"}]},
    ]
    before = simulator.run(policies, fixtures)
    assert before[0]["verdict"]["status"] in {
        "PROHIBITED",
        "UNKNOWN",
        "APPROVAL_REQUIRED",
        "NO_RESTRICTION_FOUND",
    }
    assert before[0]["verdict"]["medications"][0]["rules"]
    assert before[1]["verdict"] is None and "정책 원본에 없는 품목" in before[1]["error"]
    # 모든 규정을 지운 후보: 기준이 없으면 판단 보류다
    candidate = {p: c for p, c in policies.items() if "/regulations/" not in p}
    after = simulator.run(candidate, fixtures[:1])
    assert after[0]["verdict"]["status"] == "UNKNOWN"
    assert after[0]["verdict"]["medications"][0]["rules"] == {}
