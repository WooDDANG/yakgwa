"""유지보수 실행의 스냅샷 폴더·수집 방식 서버 설정(#370).

네트워크·LLM 없이 돈다. 스냅샷은 임시 폴더에만 쓰고, 공용 `data/snapshots/`와 저장소 작업 트리가
그대로인지 확인한다.
"""

import hashlib
import subprocess
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from test_contracts import errors

from checker import fetch as fetch_module
from checker.config import load_sources
from checker.replay import replay_client
from checker.store import SnapshotStore
from patcher import worker
from patcher.backend import RunError
from patcher.runconfig import (
    COLLECT_MODE_ENV,
    REPLAY_DIR_ENV,
    SNAPSHOT_DIR_ENV,
    ConfigError,
    RunConfig,
)

REPO = Path("/repo")
SOURCE = {s.id: s for s in load_sources()}["ncd-application"]
REAL_REPO = Path(worker.REPO)


def test_without_settings_the_defaults_match_the_current_behavior():
    config = RunConfig.from_env({}, REPO)
    assert config.snapshot_dir == REPO / "data" / "snapshots"
    assert config.collect_mode == "live"
    assert config.replay_dir is None


def test_settings_change_the_snapshot_folder_and_collect_mode(tmp_path):
    (tmp_path / "archive").mkdir()
    env = {
        SNAPSHOT_DIR_ENV: "/tmp/x/snap",
        COLLECT_MODE_ENV: "replay",
        REPLAY_DIR_ENV: "archive",
    }
    config = RunConfig.from_env(env, tmp_path)
    assert config.snapshot_dir == Path("/tmp/x/snap")
    assert config.collect_mode == "replay"
    assert config.replay_dir == tmp_path / "archive"  # 상대 경로는 저장소 기준


def test_unknown_mode_or_replay_without_a_folder_is_a_run_error():
    with pytest.raises(ConfigError):
        RunConfig.from_env({COLLECT_MODE_ENV: "offline"}, REPO)
    with pytest.raises(RunError, match=REPLAY_DIR_ENV):
        RunConfig.from_env({COLLECT_MODE_ENV: "replay"}, REPO)


def test_a_replay_folder_that_does_not_exist_is_a_run_error(tmp_path):
    env = {COLLECT_MODE_ENV: "replay", REPLAY_DIR_ENV: "archives/typo"}
    with pytest.raises(ConfigError, match="archives/typo"):
        RunConfig.from_env(env, tmp_path)
    (tmp_path / "file").write_text("폴더가 아니다", encoding="utf-8")
    with pytest.raises(ConfigError, match="폴더"):
        RunConfig.from_env({**env, REPLAY_DIR_ENV: "file"}, tmp_path)
    # 라이브 모드에서는 보관본 폴더를 쓰지 않으므로 없어도 된다
    live = {COLLECT_MODE_ENV: "live", REPLAY_DIR_ENV: "archives/typo"}
    assert RunConfig.from_env(live, tmp_path).replay_dir == tmp_path / "archives" / "typo"


@pytest.mark.parametrize(
    "url",
    [
        "https://example.go.jp",  # 호스트만 있으면 httpx가 끝에 /를 붙인다
        "https://example.go.jp/日本語/ページ",  # 비ASCII 경로는 퍼센트 인코딩된다
        "https://example.go.jp:443/a b",  # 기본 포트는 빠지고 공백은 인코딩된다
    ],
)
def test_replay_answers_a_source_url_that_httpx_normalises(tmp_path, url):
    (tmp_path / "page.html").write_text("<p>보관본</p>", encoding="utf-8")
    source = SimpleNamespace(id="page", url=url)
    with replay_client(tmp_path, [source]) as client:
        assert client.get(url).text == "<p>보관본</p>"
        assert client.get("https://example.go.jp/없는-주소").status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"snapshot_dir": "/tmp/x"},
        {"collect_mode": "replay"},
        {"options": {"snapshot_dir": "/tmp/x"}},
        {"options": {"collect_mode": "replay"}},
        {"input": {"kind": "official_sources", "snapshot_dir": "/tmp/x"}},
        {"input": {"kind": "official_sources", "collect_mode": "replay"}},
    ],
)
def test_the_request_body_cannot_carry_these_settings(body):
    request = {"purpose": "operation", "input": {"kind": "official_sources"}}
    merged = {**request, **body, "input": body.get("input", request["input"])}
    assert errors("patch-request", request) == []
    assert errors("patch-request", merged)


def _tree(root: Path) -> dict[str, str]:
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


def test_a_replay_run_reads_the_archive_and_writes_only_to_the_set_folder(
    tmp_path, monkeypatch, page
):
    archive, snapshots = tmp_path / "archive", tmp_path / "snap"
    archive.mkdir()
    (archive / f"{SOURCE.id}.html").write_bytes(page("ncd_en_2024-07-12"))
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(snapshots))
    monkeypatch.setenv(COLLECT_MODE_ENV, "replay")
    monkeypatch.setenv(REPLAY_DIR_ENV, str(archive))

    def no_network(*args, **kwargs):
        raise AssertionError("재생 모드는 공식 URL에 접속하지 않는다")

    monkeypatch.setattr(worker, "make_client", no_network)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", no_network)
    shared = REAL_REPO / "data" / "snapshots"
    before_shared = _tree(shared) if shared.exists() else {}
    before_status = _git_status()

    with ExitStack() as resources:
        collect = worker.default_collector([SOURCE], {"use_llm": False}, lambda *_: None, resources)
        policy_root = tmp_path / "policies"
        policy_root.mkdir()
        report, saved = collect(policy_root)

    assert SnapshotStore(snapshots).load(SOURCE.id)[0] is not None  # 설정한 폴더에 기준 스냅샷
    assert saved
    assert (_tree(shared) if shared.exists() else {}) == before_shared
    assert _git_status() == before_status


def test_a_replay_run_without_the_archive_page_does_not_reach_the_site(tmp_path, monkeypatch):
    (tmp_path / "archive").mkdir()
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(tmp_path / "snap"))
    monkeypatch.setenv(COLLECT_MODE_ENV, "replay")
    monkeypatch.setenv(REPLAY_DIR_ENV, str(tmp_path / "archive"))
    monkeypatch.setattr(worker, "make_client", lambda: pytest.fail("공식 URL 접속"))
    monkeypatch.setattr(fetch_module.time, "sleep", lambda s: None)
    from patcher import official

    with ExitStack() as resources:
        collect = worker.default_collector([SOURCE], {"use_llm": False}, lambda *_: None, resources)
        with pytest.raises(official.CollectionError):
            collect(tmp_path)


def test_the_default_backend_uses_the_set_snapshot_folder(tmp_path, monkeypatch):
    monkeypatch.setenv(SNAPSHOT_DIR_ENV, str(tmp_path / "snap"))
    harness = worker.default_backend("run1", lambda *_: None)
    assert Path(harness.store.root) == tmp_path / "snap"
