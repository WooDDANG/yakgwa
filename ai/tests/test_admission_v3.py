"""Delta 3.0.0(#500): 현재 정책 조회, 승인 판정, 격리 검증 경로. 원문과 값은 시험용이다."""

import hashlib
import json
import subprocess

import httpx
import pytest
from test_delta_v2 import PAGE_URL, save

from checker.store import SnapshotStore
from core.admission_v3 import fetch_current_policy, verify_v3
from core.runner import SimulationError
from core.target import REPO

FIXTURES = REPO / "contracts" / "regulation" / "fixtures" / "delta-v3" / "valid"
HASH = "c" * 64
POLICY = {"stateHash": HASH}


@pytest.fixture
def store(tmp_path) -> SnapshotStore:
    store = SnapshotStore(tmp_path / "state")
    save(store, "test-source", PAGE_URL, ["시험용 가상 원문"])
    return store


def delta(store, **changes) -> dict:
    value = json.loads((FIXTURES / "update-parameter.json").read_text(encoding="utf-8"))
    state, _ = store.load("test-source")
    value["baseStateHash"] = HASH
    value["evidence"][0]["snapshotSha256"] = state.raw_sha256
    return {**value, **changes}


class Sandbox:
    def __init__(self, report=None):
        self.report = report or {"ok": True, "changed": []}
        self.calls = []

    def verify_policy_delta(self, files, policy, delta):
        self.calls.append((policy, delta))
        if isinstance(self.report, Exception):
            raise self.report
        return self.report


def test_an_admitted_delta_is_verified_in_the_sandbox(store):
    sandbox = Sandbox({"ok": True, "changed": [{"medicationId": "m1"}]})
    proposal, changed = verify_v3(delta(store), store, POLICY, {}, runner=sandbox)
    assert (proposal.status, proposal.reasons) == ("VALIDATED", [])
    assert changed == [{"medicationId": "m1"}] and len(sandbox.calls) == 1


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"contractVersion": "2.0.0"}, "contractVersion"),
        ({"baseStateHash": "d" * 64}, "상태 해시"),
        ({"unresolvedQuestions": ["?"]}, "미해결"),
        ({"hypothetical": True}, "가상"),
        (
            {"proposedChanges": [{"path": "/ruleType", "before": "a", "after": "b"}]},
            "(root)",
        ),
    ],
)
def test_a_blocked_delta_never_reaches_the_sandbox(store, changes, reason):
    sandbox = Sandbox()
    proposal, _ = verify_v3(delta(store, **changes), store, POLICY, {}, runner=sandbox)
    assert proposal.status == "ESCALATED" and not sandbox.calls
    assert reason in " ".join(proposal.reasons)


def test_evidence_that_is_not_in_the_snapshot_is_blocked(store):
    value = delta(store)
    value["evidence"][0]["excerpt"] = "원문에 없는 글"
    proposal, _ = verify_v3(value, store, POLICY, {}, runner=Sandbox())
    assert proposal.status == "ESCALATED" and "발췌" in proposal.reasons[0]


@pytest.mark.parametrize(
    "report",
    [{"ok": False, "errors": ["변경 전 값이 다름"]}, SimulationError("실행 실패")],
)
def test_a_sandbox_rejection_fails_the_proposal(store, report):
    proposal, _ = verify_v3(delta(store), store, POLICY, {}, runner=Sandbox(report))
    assert proposal.status == "FAILED" and proposal.reasons


def test_current_policy_is_read_with_the_internal_token():
    def handler(request):
        assert request.url.path == "/internal/current-policy"
        assert request.headers["x-internal-token"] == "t"
        return httpx.Response(200, json=POLICY)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    assert fetch_current_policy("http://be.test/", "t", client=client) == POLICY


def test_the_sandbox_entry_applies_the_delta_with_the_real_be(store, tmp_path):
    """컨테이너 없이 샌드박스 진입점을 그대로 실행한다(BE 의존성이 설치돼 있을 때)."""
    tsx = REPO / "be" / "node_modules" / ".bin" / "tsx"
    if not tsx.exists():
        pytest.skip("BE 의존성이 없다")
    removed = json.loads((FIXTURES / "remove-repealed.json").read_text(encoding="utf-8"))
    policy = {
        "reviewedOn": "2026-01-01",
        "countries": [
            {"countryCode": "JP", "coverage": {}, "classifications": None, "ingredientLinks": None}
        ],
        "groups": [],
        "regulations": [removed["proposedChanges"][0]["before"]],
        "sources": [{"id": "test-source", "authority": "a", "url": "https://a.test"}],
        "medications": [],
    }
    # BE의 canonicalJson과 같은 직렬화(검토일은 해시에 넣지 않는다)
    content = {key: value for key, value in policy.items() if key != "reviewedOn"}
    canonical = json.dumps(content, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    policy["stateHash"] = removed["baseStateHash"] = hashlib.sha256(canonical.encode()).hexdigest()
    (tmp_path / "delta.json").write_text(
        json.dumps({"policy": policy, "delta": removed}), encoding="utf-8"
    )
    done = subprocess.run(
        [tsx, "src/loaders/verify-policy-delta.ts", "--input", tmp_path / "delta.json"],
        cwd=REPO / "be",
        capture_output=True,
        check=True,
        timeout=60,
    )
    assert json.loads(done.stdout) == {"ok": True, "changed": []}
