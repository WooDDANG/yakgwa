"""데모 대상 실행도 요청의 base_commit으로 만든 사본에서 검증·수정한다(#189).

저장소 사본(임시 git 저장소)에서 시험한다. 실제 저장소의 작업 트리와 브랜치는 건드리지 않는다.
"""

import json
import shutil
import subprocess
import tempfile

import pytest
from test_patcher import FakeRunner

from api import worker
from api.runs import read_json
from core.target import DEMO_TARGET, Target, TargetError, prepare_target
from patcher.harness import Harness

POLICY = "ai/demo-target/data/policies/jp.json"


def git(root, *args) -> str:
    return subprocess.run(
        ["git", "-C", str(root), *args], capture_output=True, text=True, check=True
    ).stdout.strip()


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """데모 대상이 든 임시 저장소: (경로, 첫 커밋, 둘째 커밋). 둘째 커밋은 정책 데이터를 바꾼다."""
    root = tmp_path / "repo"
    shutil.copytree(
        DEMO_TARGET, root / "ai" / "demo-target", ignore=shutil.ignore_patterns("node_modules")
    )
    git(root, "init", "-q")
    git(root, "config", "user.email", "t@example.com")
    git(root, "config", "user.name", "t")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "first")
    first = git(root, "rev-parse", "HEAD")
    (root / POLICY).write_text((root / POLICY).read_text(encoding="utf-8") + "\n", encoding="utf-8")
    git(root, "commit", "-qam", "second")
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    monkeypatch.setattr(worker, "REPO", root)
    return root, first, git(root, "rev-parse", "HEAD")


def run_demo(tmp_path, runner, **request) -> dict:
    folder = tmp_path / "run"
    folder.mkdir()
    body = {"input": {"kind": "scenario", "scenario_id": "S1"}, **request}
    (folder / "request.json").write_text(json.dumps(body), encoding="utf-8")
    shell = Target(DEMO_TARGET)  # 하네스 조립이 주는 기본 대상(사본이 이것을 대신해야 한다)

    def make(run_id, options, on_stage, resources):
        return Harness(shell, runner, None, log=lambda _: None, on_stage=on_stage)

    worker.run(folder, make)
    return read_json(folder / "result.json")


def test_prepare_target_reads_the_commit_not_the_working_tree(repo, tmp_path):
    root, first, second = repo
    (root / POLICY).write_text("{}", encoding="utf-8")  # 커밋하지 않은 변경
    target = prepare_target(root, first, tmp_path / "copy")
    assert target.read("data/policies/jp.json").rstrip() == git(root, "show", f"{first}:{POLICY}")
    assert target.git_commit() == first
    assert target.display == "ai/demo-target"  # 데모 대상임을 알리는 표시


def test_unknown_commits_and_missing_targets_are_target_errors(repo, tmp_path):
    root, first, _ = repo
    for revision in ("f" * 40, "no-such-ref", "--all"):
        with pytest.raises(TargetError, match="기준 커밋"):
            prepare_target(root, revision, tmp_path / "copy")
    empty = git(root, "commit-tree", "-m", "empty", "4b825dc642cb6eb9a060e54bf8d69288fbee4904")
    with pytest.raises(TargetError, match="기준 커밋"):
        prepare_target(root, empty, tmp_path / "copy")
    assert not (tmp_path / "copy").exists()


def test_a_demo_run_works_on_a_copy_of_the_base_commit_and_removes_it(repo, tmp_path):
    root, first, second = repo
    head, status = git(root, "rev-parse", "--abbrev-ref", "HEAD"), git(root, "status", "--short")
    runner = FakeRunner()
    result = run_demo(tmp_path, runner, base_commit=first)
    assert result["status"] == "DONE" and result["record"]["base_commit"] == first
    proposal = read_json(tmp_path / "run" / "run" / "proposal.json")
    assert proposal["base_commit"] == first and proposal["target"] == "ai/demo-target"
    assert list((tmp_path / "scratch").iterdir()) == []  # 사본 삭제
    assert (git(root, "rev-parse", "--abbrev-ref", "HEAD"), git(root, "status", "--short")) == (
        head,
        status,
    )
    assert git(root, "rev-parse", "HEAD") == second


def test_the_baseline_runs_on_the_commit_contents(repo, tmp_path):
    root, first, _ = repo
    seen = []

    class Spy(FakeRunner):
        def validate(self, files, format_paths, cases):
            seen.append(files["data/policies/jp.json"])
            return super().validate(files, format_paths, cases)

    run_demo(tmp_path, Spy(), base_commit=first)
    expected = git(root, "show", f"{first}:{POLICY}").encode()
    assert seen[0].rstrip(b"\n") == expected.rstrip(b"\n")  # 첫 커밋의 정책 데이터(기준 검증)
    assert seen[0] != (root / POLICY).read_bytes()  # HEAD의 것이 아니다


def test_an_unknown_base_commit_is_a_run_error_and_validates_nothing(repo, tmp_path):
    runner = FakeRunner()
    result = run_demo(tmp_path, runner, base_commit="f" * 40)
    assert result["status"] == "ERROR" and "기준 커밋" in result["error"]
    assert runner.runs == 0 and list((tmp_path / "scratch").iterdir()) == []


def test_the_copy_is_removed_when_the_run_fails_too(repo, tmp_path):
    root, first, _ = repo
    result = run_demo(tmp_path, FakeRunner(base_ok=False), base_commit=first)
    assert result["status"] == "ERROR"  # 기준 검증 실패는 실행 오류다
    assert list((tmp_path / "scratch").iterdir()) == []


def test_a_demo_run_without_a_base_commit_keeps_using_the_demo_folder(repo, tmp_path):
    runner = FakeRunner()
    result = run_demo(tmp_path, runner)
    assert result["status"] == "DONE" and runner.runs > 0
