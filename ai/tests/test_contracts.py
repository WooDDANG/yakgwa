"""공유 계약(저장소 루트 contracts/)과 그 예시, 하네스 결과가 서로 맞는지 본다(#14 1단계)."""

import hashlib
import json
import shutil

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from test_patcher import S3_RIGHT, SCENARIOS, FakeClient, FakeRunner, answer, scenario

from checker.llm import LlmError
from patcher.harness import Harness
from patcher.proposal import write_outputs
from patcher.target import DEMO_TARGET, REPO, Target
from patcher.truth import truth_for

CONTRACTS = REPO / "contracts"
EXAMPLES = CONTRACTS / "examples"
SCHEMAS = {
    path.name.removesuffix(".schema.json"): json.loads(path.read_text(encoding="utf-8"))
    for path in sorted(CONTRACTS.glob("*.schema.json"))
}
REGISTRY = Registry().with_resources(
    (schema["$id"], Resource.from_contents(schema)) for schema in SCHEMAS.values()
)
EXAMPLE_FOLDERS = sorted(p for p in EXAMPLES.iterdir() if p.is_dir() and p.name != "requests")


def errors(name: str, data) -> list[str]:
    validator = Draft202012Validator(SCHEMAS[name], registry=REGISTRY)
    return [
        f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in validator.iter_errors(data)
    ]


@pytest.fixture
def target(tmp_path):
    root = tmp_path / "target"
    shutil.copytree(DEMO_TARGET, root, ignore=shutil.ignore_patterns("node_modules"))
    return Target(root)


def test_the_schemas_are_valid_json_schema():
    assert sorted(SCHEMAS) == [
        "change-proposal",
        "check-result",
        "maintenance-run",
        "patch-request",
        "regulation-delta",
        "validation-result",
    ]
    for schema in SCHEMAS.values():
        Draft202012Validator.check_schema(schema)


@pytest.mark.parametrize(
    "path", sorted((EXAMPLES / "requests").glob("*.json")), ids=lambda p: p.stem
)
def test_example_requests_match_the_contract(path):
    assert errors("patch-request", json.loads(path.read_text(encoding="utf-8"))) == []


def test_requests_that_break_the_contract_are_rejected():
    assert errors("patch-request", {"input": {"kind": "scenario"}})  # scenario_id 없음
    assert errors("patch-request", {"input": {"kind": "deltas", "deltas": []}})
    too_many = {"input": {"kind": "scenario", "scenario_id": "S3"}, "options": {"max_attempts": 9}}
    assert errors("patch-request", too_many)
    assert errors("patch-request", {"input": {"kind": "scenario", "scenario_id": "S3"}, "x": 1})


def test_every_scenario_has_an_example():
    assert [p.name for p in EXAMPLE_FOLDERS] == sorted(p.stem for p in SCENARIOS.glob("*.json"))


@pytest.mark.parametrize("folder", EXAMPLE_FOLDERS, ids=lambda p: p.name)
def test_example_results_match_the_contract_and_their_files(folder):
    run = json.loads((folder / "run.json").read_text(encoding="utf-8"))
    assert errors("maintenance-run", run) == []
    report = (folder / "report.md").read_text(encoding="utf-8")  # 변경 보고서는 끝난 실행마다
    assert report.startswith(f"# 변경 보고서 {run['run_id']}\n")
    has_proposal = run["result"] in ("VALIDATED", "FAILED")  # 수정안은 이 둘에만 있다(용어집)
    assert (folder / "proposal.json").exists() == has_proposal
    assert (folder / "patch.diff").exists() == has_proposal
    if not has_proposal:
        assert run["approvable"] is False and "수정안이 없다" in report
        return
    proposal = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    assert errors("change-proposal", proposal) == []
    patch = (folder / "patch.diff").read_bytes()
    expected = hashlib.sha256(patch).hexdigest() if proposal["files"] else None
    assert proposal["proposal_hash"] == expected
    for attempt in proposal["validation_attempts"]:
        log = (folder / attempt["log_path"]).read_bytes()
        assert hashlib.sha256(log).hexdigest() == attempt["log_sha256"]
    assert (run["run_id"], run["result"], run["approvable"]) == (
        proposal["run_id"],
        proposal["status"],
        proposal["approvable"],
    )
    for path in folder.rglob("*"):
        if path.is_file():
            text = path.read_text(encoding="utf-8")
            assert "/home/" not in text and "/tmp/" not in text, path  # 로컬 경로를 남기지 않는다


def test_harness_output_matches_the_contract(target, tmp_path):
    harness = Harness(
        target, FakeRunner(verdicts=S3_RIGHT), FakeClient([answer()]), log=lambda _: None
    )
    state = harness.propose(
        scenario("S3"), "S3", run_id="S3-contract", truth=truth_for("S3"), hypothetical=False
    )
    folder = write_outputs(state, target, tmp_path / "patches")
    proposal = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    assert errors("change-proposal", proposal) == []
    kinds = [a["kind"] for a in proposal["validation_attempts"]]
    assert kinds == ["BASELINE", "CODE_PATCH", "SANDBOX", "GROUND_TRUTH"]
    assert proposal["approvable"] is True
    assert all((folder / a["log_path"]).is_file() for a in proposal["validation_attempts"])
    assert proposal["target"] == "target"  # 저장소 밖의 대상은 폴더 이름만 남긴다
    assert proposal["base_commit"] is None  # Git 밖이면 기준은 지문뿐이다
    assert (
        proposal["proposal_hash"]
        == hashlib.sha256((folder / "patch.diff").read_bytes()).hexdigest()
    )
    assert "logs" not in proposal


class FailingClient(FakeClient):
    def complete_json(self, messages, name, schema, max_tokens=24_000):
        raise LlmError("응답 시간 초과")


def test_llm_failures_are_holds_that_can_be_rerun(target, tmp_path):
    harness = Harness(target, FakeRunner(), FailingClient([]), log=lambda _: None)
    state = harness.propose(scenario("S3"), "S3", run_id="S3-llm-down", hypothetical=False)
    assert state.status == "ESCALATED" and state.approvable is False
    assert state.escalations[0]["retryable"] is True
    folder = write_outputs(state, target, tmp_path / "patches")
    assert not (folder / "proposal.json").exists()  # 사람 확인 필요에는 수정안이 없다
    report = (folder / "report.md").read_text(encoding="utf-8")
    assert "다시 실행하면 풀릴 수 있다" in report and "수정안이 없다" in report
    assert [a["kind"] for a in state.validation_attempts] == ["BASELINE"]
    assert (folder / state.validation_attempts[0]["log_path"]).is_file()


def test_model_holds_cannot_be_fixed_by_rerunning(target):
    decline = answer(decision="ESCALATE", reason_ko="입력에 없는 정보", handler_ts="", test_ts="")
    harness = Harness(target, FakeRunner(), FakeClient([decline]), log=lambda _: None)
    state = harness.propose(scenario("S3"), "S3", hypothetical=False)
    assert state.escalations[0]["retryable"] is False


def test_the_demo_engine_is_named_by_its_path_in_the_repository():
    assert Target(DEMO_TARGET).display == "ai/demo-target"
