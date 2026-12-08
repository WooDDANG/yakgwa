"""공유 계약(저장소 루트 contracts/)과 그 예시, 하네스 결과가 서로 맞는지 본다(#14 1단계)."""

import hashlib
import json
import shutil

import pytest
from jsonschema import Draft202012Validator
from test_patcher import S3_RIGHT, SCENARIOS, FakeClient, FakeRunner, answer, scenario

from core.contracts import ID_PREFIX, ContractError, contract_validator, load_schemas
from core.target import DEMO_TARGET, REPO, Target
from llm.client import LlmError
from patcher.harness import Harness
from patcher.proposal import write_outputs
from patcher.truth import truth_for

CONTRACTS = REPO / "contracts"
EXAMPLES = CONTRACTS / "examples"
SCHEMAS = {
    schema_id.removeprefix(ID_PREFIX): schema for schema_id, schema in load_schemas().items()
}
FIXTURES = CONTRACTS / "assessment" / "fixtures"
# 시나리오 실행 결과 폴더만. 요청 예시(requests)와 출처 점검 내역 예시(source-checks)는 아니다.
NOT_SCENARIOS = {"requests", "source-checks"}
EXAMPLE_FOLDERS = sorted(
    p for p in EXAMPLES.iterdir() if p.is_dir() and p.name not in NOT_SCENARIOS
)


def errors(name: str, data) -> list[str]:
    validator = contract_validator(name)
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
        # 하위 폴더의 생성된 판정 계약(#277)도 $id로 함께 등록한다
        "assessment:answer",
        "assessment:question",
        "assessment:request",
        "assessment:result",
        "change-proposal",
        "check-result",
        "maintenance-run",
        "patch-request",
        "regulation-delta",
        # BE Zod에서 생성한 Delta v2(#287). fixture는 tests/test_delta_v2.py가 검증한다
        "regulation:delta",
        # 손으로 관리하는 출처 점검 내역 계약. 예시는 아래 시험이 검증한다
        "source-check-summary",
        # BE Zod에서 생성한 출처 레코드(#324). 출처 목록은 tests/test_source_catalog.py가 검증한다
        "source:record",
        "validation-result",
    ]
    for schema in SCHEMAS.values():
        Draft202012Validator.check_schema(schema)


def fixtures(kind: str) -> list:
    return sorted(FIXTURES.glob(f"*/{kind}/*.json"))


def fixture_id(path) -> str:
    return f"{path.parent.parent.name}/{path.stem}"


def test_every_assessment_contract_has_valid_and_invalid_fixtures():
    contracts = sorted(
        name.removeprefix("assessment:") for name in SCHEMAS if name.startswith("assessment:")
    )
    for kind in ("valid", "invalid"):
        assert sorted({p.parent.parent.name for p in fixtures(kind)}) == contracts


# BE 시험(be/tests/contracts.test.ts)과 같은 공통 fixture가 Python에서도 같은 결과를 낸다(CT01)
@pytest.mark.parametrize("path", fixtures("valid"), ids=fixture_id)
def test_valid_assessment_fixtures_pass(path):
    name = f"assessment:{path.parent.parent.name}"
    assert errors(name, json.loads(path.read_text(encoding="utf-8"))) == []


@pytest.mark.parametrize("path", fixtures("invalid"), ids=fixture_id)
def test_invalid_assessment_fixtures_fail(path):
    name = f"assessment:{path.parent.parent.name}"
    assert errors(name, json.loads(path.read_text(encoding="utf-8")))


def write_schema(folder, name: str, schema: dict) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}.schema.json").write_text(json.dumps(schema), encoding="utf-8")


def test_schemas_in_subfolders_are_registered_by_id(tmp_path):
    write_schema(tmp_path, "root", {"$id": "urn:t:root", "$ref": "urn:t:nested:leaf"})
    write_schema(tmp_path / "nested" / "deeper", "leaf", {"$id": "urn:t:nested:leaf"})
    assert sorted(load_schemas(tmp_path)) == ["urn:t:nested:leaf", "urn:t:root"]


@pytest.mark.parametrize(
    "ref",
    [
        "https://example.com/schema.json",
        "https://json-schema.org/draft/2020-12/schema#/$defs/x",
        "other.schema.json",
        "urn:t:missing",
    ],
)
def test_refs_that_are_not_local_contracts_are_rejected(tmp_path, ref):
    write_schema(tmp_path, "a", {"$id": "urn:t:a", "properties": {"x": {"$ref": ref}}})
    with pytest.raises(ContractError, match="로컬에서 풀 수 없는"):
        load_schemas(tmp_path)


def test_schemas_without_or_with_duplicate_ids_are_rejected(tmp_path):
    write_schema(tmp_path, "a", {"type": "object"})
    with pytest.raises(ContractError, match="\\$id가 없다"):
        load_schemas(tmp_path)
    write_schema(tmp_path, "a", {"$id": "urn:t:a"})
    write_schema(tmp_path / "sub", "b", {"$id": "urn:t:a"})
    with pytest.raises(ContractError, match="겹친다"):
        load_schemas(tmp_path)


@pytest.mark.parametrize(
    "path", sorted((EXAMPLES / "requests").glob("*.json")), ids=lambda p: p.stem
)
def test_example_requests_match_the_contract(path):
    assert errors("patch-request", json.loads(path.read_text(encoding="utf-8"))) == []


def test_requests_that_break_the_contract_are_rejected():
    assert errors("patch-request", {"input": {"kind": "scenario"}})  # scenario_id 없음
    assert errors("patch-request", {"input": {"kind": "deltas", "deltas": []}})
    too_many = {"input": {"kind": "official_sources"}, "options": {"max_attempts": 9}}
    assert errors("patch-request", too_many)
    assert errors("patch-request", {"input": {"kind": "official_sources"}, "x": 1})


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


def test_source_check_summary_example_matches_the_contract():
    example = json.loads(
        (EXAMPLES / "source-checks" / "source-check-summary.json").read_text(encoding="utf-8")
    )
    assert errors("source-check-summary", example) == []
    # 변경 없던 출처와 서식만 달라진 출처도 같은 목록에 있고, 바뀐 구간은 분류와 반영 방식을 가진다
    statuses = {source["source_id"]: source["status"] for source in example["sources"]}
    assert set(statuses.values()) == {"changed", "noise_only", "unchanged"}
    findings = [f for source in example["sources"] for f in source["findings"]]
    assert {f["apply_mode"] for f in findings} == {"DATA", "CODE_REQUIRED", None}


def test_source_check_summary_rejects_unknown_status_kind_and_apply_mode():
    source = {"source_id": "a", "status": "changed", "findings": [{"kind": "VALUE_CHANGED"}]}
    ok = {"run_id": "r", "sources": [source]}
    assert errors("source-check-summary", ok) == []
    for broken in (
        {"run_id": "r", "sources": [{**source, "status": "새 상태"}]},
        {"run_id": "r", "sources": [{**source, "findings": [{"kind": "NEW_KIND"}]}]},
        {
            "run_id": "r",
            "sources": [{**source, "findings": [{"kind": "NEW_RULE", "apply_mode": "X"}]}],
        },
        {"run_id": "r", "sources": [{**source, "previous_hash": "not-a-hash"}]},
        {"sources": [source]},
    ):
        assert errors("source-check-summary", broken) != []
