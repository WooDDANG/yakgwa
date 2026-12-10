"""공유 계약(저장소 루트 contracts/)과 그 예시, 하네스 결과가 서로 맞는지 본다(#14 1단계)."""

import hashlib
import json

import pytest
from jsonschema import Draft202012Validator

from core.contracts import ID_PREFIX, ContractError, contract_validator, load_schemas
from core.target import REPO

CONTRACTS = REPO / "contracts"
EXAMPLES = CONTRACTS / "examples"
SCHEMAS = {
    schema_id.removeprefix(ID_PREFIX): schema for schema_id, schema in load_schemas().items()
}
FIXTURES = CONTRACTS / "assessment" / "fixtures"
# 시나리오 실행 결과 폴더만. 요청 예시(requests)와 출처 점검 내역 예시(source-checks)는 아니다.
NOT_SCENARIOS = {"requests", "source-checks", "reports"}
EXAMPLE_FOLDERS = sorted(
    p for p in EXAMPLES.iterdir() if p.is_dir() and p.name not in NOT_SCENARIOS
)


def errors(name: str, data) -> list[str]:
    validator = contract_validator(name)
    return [
        f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in validator.iter_errors(data)
    ]


def test_the_schemas_are_valid_json_schema():
    assert sorted(SCHEMAS) == [
        # 하위 폴더의 생성된 판정 계약(#277)도 $id로 함께 등록한다
        "assessment:answer",
        "assessment:question",
        "assessment:request",
        "assessment:result",
        "change-proposal",
        "check-result",
        "maintenance-report",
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


@pytest.mark.parametrize("folder", EXAMPLE_FOLDERS, ids=lambda p: p.name)
def test_example_results_match_the_contract_and_their_files(folder):
    run = json.loads((folder / "run.json").read_text(encoding="utf-8"))
    assert errors("maintenance-run", run) == []
    report = (folder / "report.md").read_text(encoding="utf-8")  # 변경 보고서는 끝난 실행마다
    assert report.startswith(f"# 변경 보고서 {run['run_id']}\n")
    has_proposal = run["result"] in ("UNVALIDATED", "VALIDATED", "FAILED")  # 용어집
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


def test_maintenance_report_example_matches_the_contract():
    path = EXAMPLES / "reports" / "maintenance-report.json"
    assert errors("maintenance-report", json.loads(path.read_text(encoding="utf-8"))) == []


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
