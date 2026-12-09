"""보관본 한 사례를 가짜 모델로 운영 흐름 끝까지 재생한다(#376, 상위 #364).

운영 요청(`official_sources`)을 HTTP 실행 API로 보내, 서버 설정(#370)의 보관본 재생 수집과 시험 전용
스냅샷 폴더로 점검 결과 → Delta v2 → 정책 원본 수정안 → 검증(대역) → 승인 가능까지 한 사례가
지나가는 얇은 길이다. 네트워크·Docker·LLM 키 없이 돈다.

- 공식 사이트: 보관본 폴더의 `<출처 ID>.html`(재생 수집). 첫 실행에는 이전 판, 둘째 실행에는 새 판.
- 기준 스냅샷: 첫 실행이 이전 판을 저장한다(기준본 없이 시작하면 저장만 하고 비교하지 않는다).
- 모델: 정해 둔 답을 주는 가짜 OpenRouter. 응답 캐시를 켜지 않고, 캐시에서 온 답이 0건임을 확인한다.
- 검증 샌드박스: 대역(Recorder). 실제 저장소 검증(Docker)은 test_backend_run.py의 repo_runner 시험.
- 정책 원본: 저장소 data/policies/를 임시 Git 저장소에 복사한 사본이다.
- 사례: 영문 개인 수입 안내(`mhlw-personal-import`) 2026-12-07 판 → "Other Drugs" 며칠분 기준
  2개월을 1개월로 바꾼 가상 판(실제 개정이 아니다).
"""

import hashlib
import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from test_api import HEADERS, TOKEN
from test_contracts import errors
from test_delta_apply import Recorder
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_english_import_guide import OTHER_DRUGS
from test_triage import item

from api import worker
from api.app import create_app
from api.runs import RunManager
from checker.store import SnapshotStore
from llm.client import Budget, LlmClient
from patcher.backend import BackendHarness
from patcher.runconfig import COLLECT_MODE_ENV, REPLAY_DIR_ENV, SNAPSHOT_DIR_ENV

SOURCE = "mhlw-personal-import"
PAGES = Path(__file__).parent / "fixtures" / "pages"
REAL_REPO = Path(worker.REPO)


class Inline:
    """유지보수 실행을 그 자리에서 하고 끝난 프로세스(수집과 연구는 서버 설정대로 만든다)."""

    def __init__(self, folder, make_backend):
        worker.run(folder, make_backend)

    def poll(self):
        return 0

    def kill(self):
        pass


def _tree(root: Path) -> dict[str, str]:
    if not root.exists():
        return {}
    return {
        str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.rglob("*"))
        if p.is_file()
    }


def _git_status() -> str:
    return subprocess.run(
        ["git", "-C", str(REAL_REPO), "status", "--porcelain"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout


class FakeModel:
    """정해 둔 답을 주는 가짜 OpenRouter. 응답 캐시를 쓰지 않는 LlmClient를 만든다."""

    def __init__(self, tmp_path: Path, answers: list[dict]) -> None:
        self.answers = answers
        self.calls = 0
        self.client = LlmClient(
            "testkey-replay",
            httpx.Client(transport=httpx.MockTransport(self._handle)),
            Budget(tmp_path / "usage.json", 10, today="2026-12-08"),
            sleep=lambda seconds: None,
            clock=lambda: 0.0,
        )

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        body = json.loads(request.content)
        content = json.dumps({"items": self.answers}, ensure_ascii=False)
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "provider": "Nvidia",
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 300},
            },
        )


@pytest.fixture
def lab(tmp_path, repo, monkeypatch):  # noqa: F811
    """시험 전용 스냅샷·보관본 폴더와 서버 설정, 가짜 모델, 실행 API 클라이언트."""
    root, base = repo
    archive = tmp_path / "archive"
    archive.mkdir()
    snapshots = tmp_path / "snapshots"
    monkeypatch.setenv(COLLECT_MODE_ENV, "replay")
    monkeypatch.setenv(REPLAY_DIR_ENV, str(archive))
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(snapshots))
    answer = item(
        1,
        "VALUE_CHANGED",
        OTHER_DRUGS,
        "days_supply_limit",
        applies_to="other drugs and quasi drugs",
        old="2",
        new="1",
        unit="months",
    )
    model = FakeModel(tmp_path, [answer])
    monkeypatch.setattr(
        worker, "build_llm_client", lambda settings, state, http: (model.client, "")
    )
    sandbox = Recorder()

    def make_backend(run_id, on_stage):
        store = SnapshotStore(worker.run_config().snapshot_dir)
        return BackendHarness(sandbox, store, root, on_stage=on_stage, log=lambda _: None)

    manager = RunManager(
        root=tmp_path / "runs",
        launch=lambda folder: Inline(folder, make_backend),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
    )
    client = TestClient(create_app(manager, TOKEN, watch=False))

    def publish(name: str) -> None:
        """보관본 폴더의 공식 페이지를 이 판으로 바꾼다."""
        shutil.copyfile(PAGES / f"{name}.html", archive / f"{SOURCE}.html")

    def start() -> dict:
        body = {
            "purpose": "operation",
            "input": {"kind": "official_sources", "source_ids": [SOURCE]},
        }
        response = client.post("/runs", json=body, headers=HEADERS)
        assert response.status_code == 202, response.text
        return client.get(f"/runs/{response.json()['run_id']}", headers=HEADERS).json()

    return SimpleNamespace(
        client=client,
        model=model,
        sandbox=sandbox,
        snapshots=snapshots,
        root=root,
        base=base,
        publish=publish,
        start=start,
    )


def test_the_first_run_only_stores_the_baseline_snapshot(lab):
    lab.publish("mhlw_en_2026-12-07")
    run = lab.start()
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "NO_CHANGE", False)
    messages = [e["message_ko"] for e in run["events"] if e["stage"] == "CHECKING_SOURCES"]
    assert any("처음 점검이라 기준 스냅샷으로 저장했다" in m for m in messages)
    assert run["delta_results"] == [] and lab.model.calls == 0 and lab.sandbox.calls == []
    state, _ = SnapshotStore(lab.snapshots).load(SOURCE)
    assert state is not None and state.raw_sha256  # 기준 스냅샷은 시험 전용 폴더에 저장됐다


def test_a_replayed_change_goes_through_the_http_run_to_an_approvable_proposal(lab, tmp_path):
    shared_before = _tree(REAL_REPO / "data" / "snapshots")
    status_before = _git_status()

    lab.publish("mhlw_en_2026-12-07")
    first = lab.start()  # 기준본 심기: 이전 판을 첫 실행이 기준 스냅샷으로 저장한다
    assert first["result"] == "NO_CHANGE" and lab.model.calls == 0
    old_hash = SnapshotStore(lab.snapshots).load(SOURCE)[0].raw_sha256

    lab.publish("mhlw_en_hypothetical_other-1-month")  # 새 판
    run = lab.start()
    assert errors("maintenance-run", run) == []
    assert (run["input_kind"], run["target"], run["base_commit"]) == (
        "official_sources",
        "backend",
        lab.base,
    )
    # 모델은 가짜가 정해 둔 답을 돌려줬다(분류·번역 각 한 번)
    usage = lab.model.client.usage
    assert (lab.model.calls, usage.requests) == (2, 2)

    # 점검 결과 → Delta v2 → 수정안 → 검증(대역) → 승인 가능
    path = tmp_path / "runs" / run["run_id"] / run["run_id"] / "logs" / "check-result.json"
    report = json.loads(path.read_text(encoding="utf-8"))
    assert errors("check-result", report) == []
    [change] = report["changes"]
    assert (change["rule_id"], change["old"], change["new"]) == ("jp-days-supply-other:*", 60, 30)
    [result] = run["delta_results"]
    assert (result["target_rule_id"], result["status"]) == ("jp-days-supply-other", "VALIDATED")
    assert (run["result"], run["approvable"]) == ("VALIDATED", True)
    assert len(lab.sandbox.calls) == 1
    proposal = lab.client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).json()
    assert errors("change-proposal", proposal) == []
    # 점검 결과와 수정안의 비용은 이 실행이 부른 모델 전부다(분류와 출처 점검 번역)
    assert report["llm_calls"] == report["llm_usage"]["requests"] == usage.requests
    assert proposal["llm_usage"] == report["llm_usage"]
    assert list(proposal["files"]) == ["data/policies/regulations/JP/jp-days-supply-other.json"]
    [snapshot] = proposal["snapshots"]
    assert snapshot["new_hash"] != old_hash
    assert snapshot["previous_hash"] == old_hash

    # 수정안에 적힌 해시(새 판·이전 판)로 원문 스냅샷을 HTTP로 열 수 있다(#186)
    for digest, page in (
        (snapshot["new_hash"], "mhlw_en_hypothetical_other-1-month"),
        (old_hash, "mhlw_en_2026-12-07"),
    ):
        served = lab.client.get(f"/snapshots/{digest}", headers=HEADERS)
        assert served.status_code == 200 and served.headers["content-type"].startswith("text/html")
        assert hashlib.sha256(served.content).hexdigest() == digest
        assert served.content == (PAGES / f"{page}.html").read_bytes()

    # 시험 전용 폴더만 바뀌고, 공용 스냅샷 폴더와 저장소 작업 트리·시험 저장소 사본은 그대로다
    assert _tree(REAL_REPO / "data" / "snapshots") == shared_before
    assert _git_status() == status_before
    assert (
        subprocess.run(
            ["git", "-C", str(lab.root), "status", "--porcelain"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        == ""
    )
