"""실제 BE 대상 독립 정답 평가(#296): 사람이 쓴 사례로 검증 통과한 수정안을 마지막에 검사한다.

이 시험의 정답 사례는 시험이 임시 폴더에 만드는 가상 사례다. 실제 정답 폴더
(be/tests/evaluation/)는 읽지 않는다. 판정은 격리 판정 실행기 대역(FakeAssessor)이 하고, 졸피뎀
규정의 수량 한도(`parameters.maximum`)로 판정을 정한다. 실제 규정의 판정이 아니다.
"""

import json

import pytest
from test_api import HEADERS
from test_assessment_simulation import FakeAssessor
from test_backend_run import Sandbox, client_for, commit_other_change, operation, results
from test_contracts import errors
from test_delta_apply import PRESCRIPTION_DAYS, ZOLPIDEM, update
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_delta_apply import repo_with_capabilities as repo_with_capabilities  # noqa: F401
from test_delta_apply import store as store  # noqa: F401 - pytest fixture

from checker.rules import VERDICTS
from core.runner import SIMULATE_ENTRY, RepoRunner, SimulationError, repo_snapshot
from patcher import __main__ as cli
from patcher.backend import BackendHarness, RunError
from patcher.simulation import RepoSimulator
from patcher.truth import (
    backend_truth_problems,
    check_backend_truth,
    fixtures_of,
    load_backend_truth,
    reference_problems,
    verdict_status,
)

ITEM = "197900575"  # 정책 원본에 있는 품목기준코드
SOURCE = "jp-pmd-act"  # 정책 원본의 출처 ID
P, U, A, N = "PROHIBITED", "UNKNOWN", "APPROVAL_REQUIRED", "NO_RESTRICTION_FOUND"


def case(case_id: str, expect: str, *, item: str = ITEM, **extra) -> dict:
    return {
        "id": case_id,
        "label_ko": f"가상 사례 {case_id}",
        "input": {
            "destination": "JP",
            "medications": [{"medicationId": item, "quantity": 30, "unit": "tablet"}],
        },
        "expect": expect,
        "sources": [{"sourceId": SOURCE, "locator": "가상 조항 1"}],
        **extra,
    }


def write(folder, name: str, *cases: dict, **fields) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    text = json.dumps({"cases": list(cases), **fields}, ensure_ascii=False)
    (folder / name).write_text(text, encoding="utf-8")


def truth_of(*cases: dict) -> dict:
    return {"source": "가상/", "cases": [dict(c) for c in cases]}


def limit_rule(limit: int, steady: dict[str, str] | None = None):
    """졸피뎀 사례는 수량 한도가 limit보다 작으면 APPROVAL_REQUIRED, 나머지는 steady의 판정."""

    def decide(files, fixture):
        if fixture["id"].startswith("zolpidem"):
            maximum = json.loads(files[ZOLPIDEM])["parameters"]["maximum"]
            return A if maximum < limit else N
        return (steady or {})[fixture["id"]]

    return decide


class TableSimulator:
    """RepoSimulator 대역: 사본(기준·수정안)마다 정해 둔 판정을 돌려준다. None은 판정하지 못함."""

    def __init__(self, before: dict, after: dict, broken: bool = False):
        self.table = {b"base": before, b"candidate": after}
        self.broken = broken
        self.calls: list[list[dict]] = []

    def run(self, files, fixtures):
        if self.broken:
            raise SimulationError("컨테이너 오류(125)")
        self.calls.append(fixtures)
        rows = []
        for fixture in fixtures:
            status = self.table[files["which"]][fixture["id"]]
            if status is None:
                rows.append({"fixtureId": fixture["id"], "verdict": None, "error": "없는 품목"})
            else:
                rows.append({"fixtureId": fixture["id"], "verdict": {"status": status}})
        return rows


BASE, CANDIDATE = {"which": b"base"}, {"which": b"candidate"}


# ---- 정답 파일 읽기 --------------------------------------------------------------------------


def test_no_folder_or_no_file_means_no_answer_key(tmp_path):
    assert load_backend_truth(tmp_path / "없음") is None
    (tmp_path / "빈 폴더").mkdir()
    assert load_backend_truth(tmp_path / "빈 폴더") is None


def test_files_are_merged_and_cases_keep_their_position(tmp_path):
    folder = tmp_path / "backend"
    write(folder, "jp.json", case("a", A), case("b", N), reviewed_on="2026-12-08")
    write(folder, "more.json", case("c", P))
    truth = load_backend_truth(folder)
    assert truth["files"] == ["jp.json", "more.json"]
    assert truth["source"] == "backend/ (2개 파일)"
    assert [(c["id"], c["at"]) for c in truth["cases"]] == [
        ("a", "jp.json cases[0]"),
        ("b", "jp.json cases[1]"),
        ("c", "more.json cases[0]"),
    ]


def test_follow_up_answers_are_checked_like_the_be_does():
    def problems(*answers):
        answered = case("a", A)
        answered["input"]["answers"] = list(answers)
        return backend_truth_problems({"cases": [answered]})

    question = f"medication.dailyDose:{ITEM}"
    assert (
        problems(
            {"questionId": question, "value": {"amount": 2, "unit": "tablet"}},
            {"questionId": question, "dontKnow": True},
            {"questionId": "trip.flag", "value": True},
            {"questionId": "trip.date", "value": "2026-12-08"},
        )
        == []
    )
    assert problems(
        {"questionId": question, "value": {"amount": "두 알"}},
        {"questionId": question, "value": 1, "dontKnow": True},
        {"questionId": question, "dontKnow": False},
        {"value": True},
    ) == [
        "cases[0].input.answers[0].value.amount: 양수여야 한다",
        "cases[0].input.answers[1]: value와 dontKnow 가운데 하나만 있어야 한다",
        "cases[0].input.answers[2].dontKnow: true여야 한다",
        "cases[0].input.answers[3].questionId: 1~128자 질문 ID가 필요하다",
    ]


def test_bad_cases_are_reported_by_position_without_their_values(tmp_path):
    folder = tmp_path / "backend"
    bad = case("x", "MAYBE-SECRET-VERDICT", item="12345")
    bad["input"]["id"] = "x"
    bad["input"]["medications"][0]["quantity"] = 0
    bad["expected"] = "typo"
    del bad["sources"]
    write(folder, "jp.json", case("a", A, label_ko="비밀 라벨"), bad)
    (folder / "broken.json").write_text("{", encoding="utf-8")
    with pytest.raises(ValueError) as caught:
        load_backend_truth(folder)
    message = str(caught.value)
    for expected in (
        "broken.json: JSON으로 읽지 못했다",
        "jp.json cases[1].expected: 모르는 필드",
        "jp.json cases[1].expect:",
        "jp.json cases[1].input.id: 모르는 필드",
        "jp.json cases[1].input.medications[0].medicationId: 9자리 품목기준코드여야 한다",
        "jp.json cases[1].input.medications[0].quantity: 양의 정수여야 한다",
        "jp.json cases[1].sources: 공식 출처가 하나 이상 있어야 한다",
    ):
        assert expected in message
    # 정답 값(기대 판정·라벨·품목)은 오류 메시지로 옮기지 않는다
    for secret in ("MAYBE-SECRET-VERDICT", "비밀 라벨", "12345", "typo"):
        assert secret not in message


def test_case_ids_must_be_unique_across_files(tmp_path):
    folder = tmp_path / "backend"
    write(folder, "a.json", case("same", A))
    write(folder, "b.json", case("other", N), case("same", N))
    with pytest.raises(ValueError, match=r"b.json cases\[1\].id: a.json cases\[0\]의 id와 겹친다"):
        load_backend_truth(folder)


def test_references_must_exist_in_the_policy_source(repo):
    root, base = repo
    files = repo_snapshot(root, base)
    good = case("good", A)
    wrong = case("wrong", A, item="000000000")
    wrong["input"]["destination"] = "SG"
    wrong["sources"][0]["sourceId"] = "no-such-source"
    truth = truth_of({**good, "at": "jp.json cases[0]"}, {**wrong, "at": "jp.json cases[1]"})
    assert reference_problems(truth, files) == [
        "jp.json cases[1].input.destination: 정책 원본에 이 나라의 규정이 없다",
        "jp.json cases[1].input.medications[0].medicationId: 정책 원본에 없는 품목이다",
        "jp.json cases[1].sources[0].sourceId: 정책 원본의 출처 목록에 없다",
    ]


# ---- 판정 비교 -------------------------------------------------------------------------------


def test_cases_are_judged_against_the_proposal_with_the_base_for_context():
    truth = truth_of(
        case("same", P),  # 기준·수정안 모두 맞음
        case("changed", N),  # 수정안이 바꿔 틀림(더 엄격)
        case("looser", A),  # 수정안이 바꿔 틀림(과소판정)
        case("old", P),  # 기준부터 달랐고 수정안이 바꾸지 않음: 기존 불일치(과소판정)
        case("fixed", A),  # 기준에서 틀렸던 것을 수정안이 바로잡음
        case("unjudged", U),  # 판정하지 못함
    )
    simulator = TableSimulator(
        {"same": P, "changed": N, "looser": A, "old": N, "fixed": N, "unjudged": None},
        {"same": P, "changed": A, "looser": N, "old": N, "fixed": A, "unjudged": None},
    )
    result = check_backend_truth(simulator, BASE, CANDIDATE, truth)
    rows = {row["id"]: row for row in result["cases"]}
    assert [(r["ok"], r["pre_existing"], r["under"]) for r in rows.values()] == [
        (True, False, False),
        (False, False, False),
        (False, False, True),
        (False, True, True),
        (True, False, False),
        (False, False, False),
    ]
    assert (rows["old"]["before"], rows["old"]["got"]) == (N, N)
    assert rows["unjudged"]["got"] is None and rows["unjudged"]["error"] == "없는 품목"
    assert {k: result[k] for k in ("total", "failed", "under", "pre_existing")} == {
        "total": 6,
        "failed": 3,
        "under": 1,
        "pre_existing": 1,
    }
    assert result["pre_existing_under"] == 1
    # 컨테이너에는 입력만 들어간다(기대 판정과 출처는 넣지 않는다)
    for fixtures in simulator.calls:
        assert all(set(f) == {"id", "destination", "medications"} for f in fixtures)


def test_a_simulation_failure_counts_every_case_as_failed():
    result = check_backend_truth(
        TableSimulator({}, {}, broken=True), BASE, CANDIDATE, truth_of(case("a", A))
    )
    assert result["failed"] == result["total"] == 1
    assert "컨테이너 오류(125)" in result["error"]


def test_fixtures_carry_the_case_id_and_input_only():
    [fixture] = fixtures_of(truth_of(case("a", A)))
    assert fixture == {
        "id": "a",
        "destination": "JP",
        "medications": [{"medicationId": ITEM, "quantity": 30, "unit": "tablet"}],
    }


# ---- 실제 BE 대상 유지보수 실행 ----------------------------------------------------------------


def harness(root, store, truth, decide=None, *, problem=None, simulator=True, sandbox=None):
    assessor = FakeAssessor(decide, problem=problem)
    built = BackendHarness(
        sandbox or Sandbox(),
        store,
        root,
        log=lambda _: None,
        simulator_for=(lambda snapshot: RepoSimulator(assessor, snapshot)) if simulator else None,
        answer_key=lambda: truth,
    )
    return built, assessor


def tighten(store, base, after=150) -> dict:
    return update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, after))


def test_a_proposal_that_keeps_every_human_verdict_stays_approvable(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    truth = truth_of(case("zolpidem-30", A), case("steady", P))
    built, assessor = harness(root, store, truth, limit_rule(300, {"steady": P}))
    state, _ = built.propose(
        "정답 통과", run_id="r1", purpose="operation", deltas=[tighten(store, base)]
    )
    assert (state.status, state.approvable) == ("VALIDATED", True)
    assert state.ground_truth["failed"] == 0 and state.ground_truth["pre_existing"] == 0
    assert [row["ok"] for row in state.ground_truth["cases"]] == [True, True]
    attempt = state.validation_attempts[-1]
    assert (attempt["kind"], attempt["ok"]) == ("GROUND_TRUTH", True)
    # 기준 정책과 수정안 정책으로 한 번씩 판정했고, 기대 판정은 컨테이너에 넣지 않았다
    [(before, sent), (after, _)] = assessor.calls
    assert json.loads(before[ZOLPIDEM])["parameters"]["maximum"] == 300
    assert json.loads(after[ZOLPIDEM])["parameters"]["maximum"] == 150
    assert "expect" not in json.dumps(sent) and "sources" not in json.dumps(sent)


def test_a_proposal_that_changes_a_human_verdict_fails(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    # 사람이 적은 기대(옛 법령): 30정은 제한 없음. 수정안은 이것을 승인 필요로 바꾼다
    truth = truth_of(case("zolpidem-30", N))
    built, _ = harness(root, store, truth, limit_rule(300))
    state, _ = built.propose(
        "정답 실패", run_id="r2", purpose="operation", deltas=[tighten(store, base)]
    )
    assert (state.status, state.approvable) == ("FAILED", False)
    assert state.ground_truth["failed"] == 1 and state.ground_truth["under"] == 0
    assert state.validation_attempts[-1]["kind"] == "GROUND_TRUTH"
    assert not state.validation_attempts[-1]["ok"]
    assert any("독립 정답을 먼저 고친 뒤 다시 실행" in note for note in state.notes)


def test_a_looser_verdict_is_a_critical_under_classification(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    truth = truth_of(case("zolpidem-30", A))
    # 한도 400: 기준(300)은 승인 필요, 수정안(600)은 제한 없음으로 완화된다
    built, _ = harness(root, store, truth, limit_rule(400))
    state, _ = built.propose(
        "완화", run_id="r3", purpose="operation", deltas=[tighten(store, base, 600)]
    )
    assert state.status == "FAILED"
    assert state.ground_truth["under"] == 1
    assert any("(과소판정 1건)" in note for note in state.notes)


def test_a_pre_existing_mismatch_is_reported_but_does_not_block(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    truth = truth_of(case("zolpidem-30", A), case("steady", A))  # steady는 기준부터 PROHIBITED
    built, _ = harness(root, store, truth, limit_rule(300, {"steady": P}))
    state, _ = built.propose(
        "기존 불일치", run_id="r4", purpose="operation", deltas=[tighten(store, base)]
    )
    assert (state.status, state.approvable) == ("VALIDATED", True)
    assert state.ground_truth["failed"] == 0 and state.ground_truth["pre_existing"] == 1
    assert any(
        "기준 정책부터 독립 정답과 다른 판정(기존 불일치)이 1건" in note for note in state.notes
    )


@pytest.mark.parametrize(
    ("problem", "simulator", "reason"),
    [
        (None, False, "격리 판정 실행기가 없다"),
        ("검증 이미지 yakgwa-repo-runner:0.1가 없다", True, "yakgwa-repo-runner:0.1가 없다"),
    ],
)
def test_an_answer_key_that_cannot_run_blocks_approval(
    repo_with_capabilities, store, problem, simulator, reason
):
    root, base = repo_with_capabilities
    built, assessor = harness(
        root, store, truth_of(case("zolpidem-30", A)), problem=problem, simulator=simulator
    )
    state, _ = built.propose(
        "실행기 없음", run_id="r5", purpose="operation", deltas=[tighten(store, base)]
    )
    assert (state.status, state.approvable) == ("FAILED", False)
    assert reason in state.ground_truth["error"] and assessor.calls == []


def test_a_malformed_answer_key_is_a_run_error_before_any_work(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    folder = tmp_path / "backend"
    write(folder, "jp.json", case("a", "MAYBE"))
    sandbox = Sandbox()
    built = BackendHarness(
        sandbox, store, root, log=lambda _: None, answer_key=lambda: load_backend_truth(folder)
    )
    with pytest.raises(RunError, match=r"jp.json cases\[0\].expect"):
        built.propose("형식 오류", run_id="r6", purpose="operation", deltas=[tighten(store, base)])
    assert sandbox.calls == []


def test_without_an_answer_key_nothing_changes(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    built, assessor = harness(root, store, None, limit_rule(300))
    state, _ = built.propose(
        "정답 없음", run_id="r7", purpose="operation", deltas=[tighten(store, base)]
    )
    assert (state.status, state.approvable, state.ground_truth) == ("VALIDATED", True, None)
    assert "GROUND_TRUTH" not in {a["kind"] for a in state.validation_attempts}
    assert assessor.calls == []


def test_a_proposal_that_failed_validation_is_not_judged(repo_with_capabilities, store):
    root, base = repo_with_capabilities
    sandbox = Sandbox(fail_paths={ZOLPIDEM})
    built, assessor = harness(
        root, store, truth_of(case("zolpidem-30", A)), limit_rule(300), sandbox=sandbox
    )
    state, _ = built.propose(
        "검증 실패", run_id="r8", purpose="operation", deltas=[tighten(store, base)]
    )
    assert state.status == "FAILED" and state.ground_truth is None and assessor.calls == []


# 재검증(#190)한 수정안도 새 기준 커밋 위에서 같은 독립 정답으로 검사한다 ----------------------


def first_patch(root, store, base) -> str:
    """독립 정답 없이 zolpidem 상한을 150으로 낮추는 수정안을 만들어 그 diff를 돌려준다."""
    built, _ = harness(root, store, None)
    state, patch = built.propose(
        "처음 수정안", run_id="r0", purpose="operation", deltas=[tighten(store, base)]
    )
    assert state.status == "VALIDATED" and patch
    return patch


@pytest.mark.parametrize(("expect", "status"), [(A, "VALIDATED"), (N, "FAILED")])
def test_a_revalidated_proposal_is_checked_against_the_answer_key(
    repo_with_capabilities, store, expect, status
):
    root, base = repo_with_capabilities
    patch = first_patch(root, store, base)
    new_base = commit_other_change(root)  # 다른 규정 파일이 바뀌어 기준 커밋이 달라졌다
    built, assessor = harness(root, store, truth_of(case("zolpidem-30", expect)), limit_rule(300))
    state, _ = built.revalidate(
        "재검증", run_id="r9", purpose="operation", patch=patch, base_commit=new_base
    )
    assert (state.status, state.approvable) == (status, status == "VALIDATED")
    attempt = state.validation_attempts[-1]
    assert (attempt["kind"], attempt["ok"]) == ("GROUND_TRUTH", status == "VALIDATED")
    assert state.ground_truth["failed"] == int(status == "FAILED")
    # 새 기준 커밋의 정책(기준)과 그 위에 diff를 적용한 정책(수정안)으로 판정했다
    [(before, _), (after, _)] = assessor.calls
    assert json.loads(before[PRESCRIPTION_DAYS])["parameters"]["maxDays"] == 21
    assert json.loads(before[ZOLPIDEM])["parameters"]["maximum"] == 300
    assert json.loads(after[ZOLPIDEM])["parameters"]["maximum"] == 150


def test_a_malformed_answer_key_stops_revalidation_before_any_work(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    patch = first_patch(root, store, base)
    new_base = commit_other_change(root)
    folder = tmp_path / "backend"
    write(folder, "jp.json", case("a", "MAYBE"))
    sandbox = Sandbox()
    built = BackendHarness(
        sandbox, store, root, log=lambda _: None, answer_key=lambda: load_backend_truth(folder)
    )
    with pytest.raises(RunError, match=r"jp.json cases\[0\].expect"):
        built.revalidate(
            "형식 오류", run_id="r10", purpose="operation", patch=patch, base_commit=new_base
        )
    assert sandbox.calls == []


def test_the_run_api_records_the_answer_key_in_the_proposal_and_report(
    tmp_path, repo_with_capabilities, store, monkeypatch
):
    root, base = repo_with_capabilities
    assessor = FakeAssessor(limit_rule(300, {"steady": A}))
    truth = truth_of(case("zolpidem-30", N), case("steady", P))
    original = BackendHarness.__init__

    def with_answer_key(self, *args, **kwargs):
        kwargs.setdefault("simulator_for", lambda snapshot: RepoSimulator(assessor, snapshot))
        kwargs.setdefault("answer_key", lambda: truth)
        original(self, *args, **kwargs)

    monkeypatch.setattr(BackendHarness, "__init__", with_answer_key)
    client = client_for(tmp_path, root, store, Sandbox())
    run = client.post("/runs", json=operation(tighten(store, base)), headers=HEADERS)
    assert run.status_code == 202
    run, proposal, report = results(client, run.json()["run_id"])
    assert (run["result"], run["approvable"]) == ("FAILED", False)
    assert errors("maintenance-run", run) == []
    assert errors("change-proposal", proposal) == []
    assert proposal["ground_truth"]["failed"] == 1
    assert proposal["ground_truth"]["pre_existing"] == 1
    assert "GROUND_TRUTH" in {a["kind"] for a in proposal["validation_attempts"]}
    assert "## 독립 정답 검사" in report
    assert "| 입력 | 기대 | 기준 | 수정안 | |" in report
    assert "| 가상 사례 zolpidem-30 | NO_RESTRICTION_FOUND | NO_RESTRICTION_FOUND |" in report
    assert "기존 불일치: 과소판정" in report
    assert "사람이 독립 정답을 먼저 고친 뒤 다시 실행한다" in report


# ---- 명령줄: 사람이 커밋하기 전에 검사 ------------------------------------------------------


def test_truth_check_reports_format_and_references(tmp_path, repo, capsys):
    root, _ = repo
    folder = tmp_path / "backend"
    write(folder, "jp.json", case("a", A))
    args = ["truth-check", "--dir", str(folder), "--root", str(root)]
    assert cli.main(args) == 0
    out = capsys.readouterr().out
    assert "형식 통과: backend/ (1개 파일) 사례 1개(제한 기대 1개, 판단 보류 기대 0개)" in out
    assert "참조 통과" in out
    write(folder, "more.json", case("b", A, item="000000000"))
    assert cli.main(args) == 1
    assert (
        "참조 오류: more.json cases[0].input.medications[0].medicationId" in capsys.readouterr().out
    )
    write(folder, "more.json", case("b", "MAYBE"))
    assert cli.main(args) == 2  # 형식 오류
    assert "more.json cases[0].expect" in capsys.readouterr().err
    assert cli.main(["truth-check", "--dir", str(tmp_path / "없음"), "--root", str(root)]) == 1
    write(folder, "more.json", case("b", A))
    assert cli.main([*args, "--commit", "없는-커밋"]) == 2
    assert "커밋 없는-커밋을 찾지 못했다" in capsys.readouterr().out


def test_truth_check_can_compare_with_the_current_policy(tmp_path, repo, capsys, monkeypatch):
    root, _ = repo
    folder = tmp_path / "backend"
    write(folder, "jp.json", case("zolpidem-30", N), case("steady", A))
    monkeypatch.setattr(cli, "RepoRunner", lambda: FakeAssessor(limit_rule(300, {"steady": N})))
    assert cli.main(["truth-check", "--dir", str(folder), "--root", str(root), "--assess"]) == 1
    out = capsys.readouterr().out
    lines = out.splitlines()
    assert f"jp.json cases[0] zolpidem-30: 기대 {N}, 지금 {N} → 맞음" in lines
    assert f"jp.json cases[1] steady: 기대 {A}, 지금 {N} → 다름: 과소판정" in lines
    assert "맞음 1개, 다름 1개(과소판정 1개)" in out


# ---- 실제 BE 판단 엔진(검증 이미지가 있을 때만) ------------------------------------------

# 이미지가 없거나 오래되면 건너뛴다(conftest.py). CI의 runner 이미지 job은 건너뛰지 않고 실패한다.
repo_runner = pytest.mark.repo_runner


@repo_runner
def test_the_real_engine_judges_cases_on_base_and_candidate_policies():
    snapshot = repo_snapshot()
    if SIMULATE_ENTRY not in snapshot:
        pytest.skip("기준 커밋에 격리 판정 진입점이 없다")
    simulator = RepoSimulator(RepoRunner(), snapshot)
    code = next(
        p.removeprefix("data/policies/medications/").removesuffix(".json")
        for p in sorted(snapshot)
        if p.startswith("data/policies/medications/")
    )
    given = {
        "destination": "JP",
        "medications": [{"medicationId": code, "quantity": 30, "unit": "tablet"}],
    }
    [probe] = simulator.run(snapshot, [{**given, "id": "probe"}])
    status = verdict_status(probe)
    assert status in VERDICTS
    # 기준 판정을 그대로 기대로 둔 자기 일관성 사례다(법령에 맞는 정답이 아니다)
    same = {"id": "same", "input": given, "expect": status, "sources": []}
    # 모든 규정을 지운 후보: 기준이 없으면 판단 보류다
    candidate = {p: c for p, c in snapshot.items() if "/regulations/" not in p}
    result = check_backend_truth(simulator, snapshot, candidate, truth_of(same))
    [row] = result["cases"]
    assert (row["before"], row["got"]) == (status, "UNKNOWN")
    assert row["ok"] == (status == "UNKNOWN")
    assert result["failed"] == (0 if status == "UNKNOWN" else 1)
