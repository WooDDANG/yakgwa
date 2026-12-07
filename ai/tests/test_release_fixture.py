"""BE의 승인·적재·복구 E2E(#295)가 쓰는 실제 BE 대상 수정안 고정본.

`be/tests/policy-deployment-mysql.test.ts`는 Python을 부르지 않고 이 고정본을 읽어, 유지보수
실행이 만든 수정안을 승인하고 정책 버전으로 적재한 뒤 복구한다. 이 시험은 지금 저장소 정책
원본으로 운영 요청 유지보수 실행(실제 BE 대상, Delta v2 입력, 검증 샌드박스 대역)을 다시 돌려
고정본과 같은지 본다.
정책 원본이나 수정안 형식이 바뀌어 어긋나면 다음 명령으로 고정본을 다시 만든다.

    UPDATE_RELEASE_FIXTURE=1 uv run pytest tests/test_release_fixture.py

바꾸는 값(졸피뎀 휴대 한도 300 mg → 150 mg)과 원문 스냅샷은 시험용 가상 값이고 실제 규정이 아니다.
"""

import json
import os

from test_api import HEADERS
from test_backend_run import Sandbox, client_for, operation, results
from test_delta_apply import ZOLPIDEM, update
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_delta_apply import repo_with_capabilities as repo_with_capabilities  # noqa: F401
from test_delta_apply import store as store  # noqa: F401 - pytest fixture

from patcher.target import REPO

FIXTURE = REPO / "be" / "tests" / "fixtures" / "real-be-proposals.json"
BASE = "<base_commit>"  # 고정본에서 기준 커밋 자리(BE 시험이 활성 정책 버전의 커밋으로 바꾼다)


def proposal_of(tmp_path, root, store, sandbox, delta) -> dict:
    """운영 요청 유지보수 실행 하나를 돌려 수정안을 기준 커밋과 무관한 형태로 돌려준다."""
    client = client_for(tmp_path, root, store, sandbox)
    run_id = client.post("/runs", json=operation(delta), headers=HEADERS).json()["run_id"]
    run, proposal, _ = results(client, run_id)
    base = proposal["base_commit"]
    patch = client.get(f"/runs/{run_id}/diff", headers=HEADERS).text
    folder = tmp_path / "runs" / run_id / run_id / "files"
    files = {path: (folder / path).read_text(encoding="utf-8") for path in proposal["files"]}
    sources = []
    for evidence in delta["evidence"]:
        state, _ = store.load(evidence["sourceId"])
        sources.append(
            {"id": evidence["sourceId"], "url": state.url, "sha256": evidence["snapshotSha256"]}
        )
    deltas = json.loads(json.dumps(proposal["regulation_deltas"]).replace(base, BASE))
    return {
        "runResult": run["result"],
        "status": proposal["status"],
        "approvable": proposal["approvable"],
        "purpose": proposal["purpose"],
        "targetKind": proposal["target_kind"],
        "proposalHash": proposal["proposal_hash"],
        "validationAttempts": [
            {"kind": a["kind"], "ok": a["ok"]} for a in proposal["validation_attempts"]
        ],
        "regulationDeltas": deltas,
        "sources": sources,
        "files": files,
        "patch": patch,
    }


def test_the_backend_release_e2e_fixture_matches_a_fresh_operation_run(
    tmp_path, repo_with_capabilities, store
):
    root, base = repo_with_capabilities
    delta = update(store, base, "jp-psychotropic-zolpidem", ("/parameters/maximum", 300, 150))
    fixture = {
        "$comment": (
            "ai/tests/test_release_fixture.py가 만든 실제 BE 대상 수정안(운영 요청, Delta v2). "
            "바꾸는 값과 원문 스냅샷은 시험용 가상 값이다. "
            "다시 만들기: cd ai && UPDATE_RELEASE_FIXTURE=1 "
            "uv run pytest tests/test_release_fixture.py"
        ),
        "baseCommitPlaceholder": BASE,
        "validated": proposal_of(tmp_path / "ok", root, store, Sandbox(), delta),
        "failed": proposal_of(tmp_path / "ng", root, store, Sandbox(fail_paths=[ZOLPIDEM]), delta),
    }
    assert (fixture["validated"]["status"], fixture["validated"]["approvable"]) == (
        "VALIDATED",
        True,
    )
    assert (fixture["failed"]["status"], fixture["failed"]["approvable"]) == ("FAILED", False)
    assert json.loads(fixture["validated"]["files"][ZOLPIDEM])["parameters"]["maximum"] == 150
    if os.environ.get("UPDATE_RELEASE_FIXTURE"):
        FIXTURE.write_text(json.dumps(fixture, ensure_ascii=False, indent=2) + "\n", "utf-8")
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == fixture, (
        "고정본이 지금 정책 원본의 유지보수 실행 결과와 다르다. "
        "UPDATE_RELEASE_FIXTURE=1 uv run pytest tests/test_release_fixture.py로 다시 만든다"
    )
