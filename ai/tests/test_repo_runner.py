"""실제 저장소 검증 runner(#289): 사본 만들기, 컨테이너 격리 조건, 단계별 결과 해석.

Docker 없이 도는 시험과, 실제 저장소 검증 이미지(yakgwa-repo-runner)가 있을 때만 도는 시험이 있다.
"""

import json
import subprocess

import pytest
from test_contracts import errors

from core.runner import (
    REPO_IMAGE_LABEL,
    REPO_SNAPSHOT,
    RepoRunner,
    parse_repo_results,
    protected,
    repo_image_digest,
    repo_snapshot,
)
from patcher.__main__ import main

EVALUATION_TEST = "be/tests/evaluation/answer.test.ts"


def vitest_report(*cases):
    return json.dumps(
        {
            "testResults": [
                {
                    "name": "/opt/runner/work/be/tests/policy-files.test.ts",
                    # Vitest처럼 실패한 시험이 있을 때만 파일이 실패다(건너뛴 시험은 아니다)
                    "status": "failed" if any(s == "failed" for _, s, _ in cases) else "passed",
                    "assertionResults": [
                        {"fullName": name, "status": status, "failureMessages": [message]}
                        for name, status, message in cases
                    ],
                }
            ]
        }
    )


def passing(tmp_path, **overrides):
    files = {
        "deps.code": "0",
        "generate.code": "0",
        "tsc.code": "0",
        "policy-load.code": "0",
        "policy-load.json": json.dumps(
            {
                "ok": True,
                "files": 40,
                "counts": {"medications": 7, "sources": 11, "regulations": 19},
                "errors": [],
            }
        ),
        "vitest.code": "0",
        "vitest.json": vitest_report(("정책 원본은 검증을 통과한다", "passed", "")),
    }
    files.update(overrides)
    folder = tmp_path / ".results"
    folder.mkdir()
    for name, content in files.items():
        (folder / name).write_text(content, encoding="utf-8")
    return folder


def test_all_stages_passing_is_ok_and_matches_the_contract(tmp_path):
    result = parse_repo_results(passing(tmp_path))
    assert result.ok and result.policy_load["ok"] and result.tests_total == 1
    assert result.impact is None  # 실제 BE 대상에는 대표 입력 판정이 아직 없다
    assert errors("validation-result", result.as_dict()) == []


def test_policy_load_failure_is_returned_per_file(tmp_path):
    report = {
        "ok": False,
        "files": 40,
        "counts": None,
        "errors": [
            "regulations/JP/jp-codeine.json: JSON 해석 실패 (SyntaxError)",
            "regulations/JP/jp-stimulants.json: 출처 jp-mhlw가 없음",
        ],
    }
    result = parse_repo_results(passing(tmp_path, **{"policy-load.json": json.dumps(report)}))
    assert not result.ok
    assert result.policy_load == report
    feedback = result.feedback()
    assert "- policy load: regulations/JP/jp-codeine.json: JSON 해석 실패" in feedback
    assert errors("validation-result", result.as_dict()) == []


def test_policy_load_that_could_not_run_reports_its_stderr(tmp_path):
    folder = passing(
        tmp_path,
        **{"policy-load.code": "1", "policy-load.json": "", "policy-load.err": "Error: 모듈 없음"},
    )
    result = parse_repo_results(folder)
    assert not result.ok and result.policy_load["errors"] == ["Error: 모듈 없음"]


def test_failed_policy_tests_are_listed(tmp_path):
    report = vitest_report(("통과", "passed", ""), ("규정 ID 중복을 막는다", "failed", "expected"))
    result = parse_repo_results(passing(tmp_path, **{"vitest.code": "1", "vitest.json": report}))
    assert not result.ok and (result.tests_total, result.tests_failed) == (2, 1)
    assert result.failures == [{"test": "규정 ID 중복을 막는다", "message": "expected"}]


def test_tests_the_suite_skips_itself_are_not_failures(tmp_path):
    # BE 시험이 환경을 보고 스스로 건너뛴 시험(예: uv가 없는 검증 컨테이너의 skipIf, #407)
    report = vitest_report(
        ("정책 원본은 검증을 통과한다", "passed", ""),
        ("유지보수 실행 전체 흐름", "skipped", ""),
        ("아직 쓰지 않은 시험", "todo", ""),
    )
    result = parse_repo_results(passing(tmp_path, **{"vitest.json": report}))
    assert result.ok and (result.tests_total, result.tests_failed) == (1, 0)
    assert result.failures == []


@pytest.mark.parametrize(
    ("status", "failed"),
    [("pending", 1), ("skipped", 0)],  # 끝나지 않은 시험은 실패고, 모두 건너뛰면 돈 시험이 없다
)
def test_an_unfinished_or_fully_skipped_run_is_not_ok(tmp_path, status, failed):
    result = parse_repo_results(
        passing(tmp_path, **{"vitest.json": vitest_report(("시험", status, ""))})
    )
    assert not result.ok and result.tests_failed == failed
    assert ("- no tests ran" in result.feedback()) == (status == "skipped")


def test_dependency_drift_and_generate_failure_are_errors(tmp_path):
    folder = passing(
        tmp_path,
        **{
            "deps.code": "1",
            "deps.txt": "pnpm-lock.yaml\nbe/package.json\n",
            "generate.code": "1",
            "generate.txt": "schema error",
        },
    )
    result = parse_repo_results(folder)
    assert not result.ok
    assert "pnpm-lock.yaml, be/package.json" in result.error
    assert "Prisma Client 생성 실패: schema error" in result.error


def test_typecheck_errors_are_collected(tmp_path):
    tsc = "src/x.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'.\n"
    result = parse_repo_results(passing(tmp_path, **{"tsc.code": "2", "tsc.txt": tsc}))
    assert not result.ok and not result.typecheck_ok
    assert result.typecheck_errors == [tsc.strip()]


def test_demo_results_keep_their_shape():
    from core.runner import ValidationResult

    assert "policy_load" not in ValidationResult(ok=True).as_dict()


@pytest.mark.parametrize(
    ("path", "blocked"),
    [
        (EVALUATION_TEST, True),
        (".env", True),
        ("be/.env.local", True),
        (".env.example", False),
        ("be/tests/policy-files.test.ts", False),
        ("data/policies/regulations/JP/jp-codeine.json", False),
    ],
)
def test_protected_paths(path, blocked):
    assert protected(path) is blocked


def test_runner_refuses_protected_paths_before_starting_a_container(tmp_path):
    runner = RepoRunner(docker=str(tmp_path / "no-docker"))
    result, formatted = runner.validate({EVALUATION_TEST: b"x", "be/.env": b"KEY=1"})
    assert not result.ok and formatted == {}
    assert EVALUATION_TEST in result.error and "be/.env" in result.error


def test_container_has_no_network_secrets_or_docker_socket():
    command = RepoRunner()._command("yakgwa-runner-x", "/tmp/work:/opt/runner/work:rw")
    joined = " ".join(command)
    assert command[command.index("--network") + 1] == "none"
    for flag in ("--read-only", "--rm", "no-new-privileges"):
        assert flag in command
    assert command[command.index("--cap-drop") + 1] == "ALL"
    assert command[command.index("--memory") + 1] == command[command.index("--memory-swap") + 1]
    assert {"--memory", "--cpus", "--pids-limit"} <= set(command)
    # 환경 변수를 넘기지 않고, 붙이는 것은 작업 공간 하나뿐이다(호스트 Docker socket 없음)
    assert not {"-e", "--env", "--env-file", "--privileged"} & set(command)
    assert command.count("-v") == 1 and "docker.sock" not in joined


# 이미지 정의 해시와 오래된 이미지 알림(#348) ---------------------------------------------------


def write(root, files):
    for path, content in files.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(content)


def test_image_digest_follows_lockfile_and_runner_definition_only(tmp_path):
    write(
        tmp_path,
        {
            "pnpm-lock.yaml": "lock: 1\n",
            "ai/runner/repo.Dockerfile": "FROM node:22-slim\n",
            "be/prisma/schema.prisma": "model A {}\n",
            "be/src/a.ts": "export const a = 1;\n",
        },
    )
    before = repo_image_digest(tmp_path)
    write(tmp_path, {"be/src/a.ts": "export const a = 2;\n"})  # 이미지에 들어가지 않는 소스
    assert repo_image_digest(tmp_path) == before
    for path, content in [
        ("pnpm-lock.yaml", "lock: 2\n"),
        ("ai/runner/repo.Dockerfile", "FROM node:24-slim\n"),
        ("be/prisma/migrations/1/migration.sql", "SELECT 1;\n"),
    ]:
        changed = repo_image_digest(tmp_path)
        write(tmp_path, {path: content})
        assert repo_image_digest(tmp_path) != changed, path


def fake_docker(tmp_path, label):
    """`docker image inspect`에 이미지가 있다고 답하고 --format에는 label을 출력하는 대역."""
    script = tmp_path / "docker"
    script.write_text(f"#!/bin/sh\necho '{label}'\n")
    script.chmod(0o755)
    return str(script)


def test_stale_image_is_skipped_with_a_rebuild_command(tmp_path):
    runner = RepoRunner(docker=fake_docker(tmp_path, "0123456789abcdef"))
    problem = runner.problem()
    assert problem is not None and "다르다" in problem
    assert "uv run python -m patcher build-repo-runner" in problem
    assert "0123456789abcdef" in problem and repo_image_digest() in problem


def test_image_built_from_the_current_definition_is_usable(tmp_path):
    runner = RepoRunner(docker=fake_docker(tmp_path, repo_image_digest()))
    assert runner.problem() is None


def test_print_label_names_the_current_definition(capsys):
    assert main(["build-repo-runner", "--print-label"]) == 0
    assert capsys.readouterr().out.strip() == f"{REPO_IMAGE_LABEL}={repo_image_digest()}"


def git(root, *args):
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@example.test", *args],
        cwd=root,
        check=True,
        capture_output=True,
    )


def test_snapshot_reads_the_base_commit_without_protected_files(tmp_path):
    files = {
        "package.json": "{}",
        "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
        "be/src/a.ts": "export const a = 1;\n",
        EVALUATION_TEST: "정답",
        "be/.env": "KEY=1",
        "be/.env.example": "KEY=",
        "data/policies/release.json": "{}",
        "fe/src/b.ts": "",
    }
    for path, content in files.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text(content, encoding="utf-8")
    git(tmp_path, "init", "-q")
    git(tmp_path, "add", ".")
    git(tmp_path, "commit", "-q", "-m", "base")
    (tmp_path / "be/src/a.ts").write_text("export const a = 2;\n", encoding="utf-8")

    snapshot = repo_snapshot(tmp_path)
    assert sorted(snapshot) == [
        "be/.env.example",
        "be/src/a.ts",
        "data/policies/release.json",
        "package.json",
        "pnpm-lock.yaml",
    ]
    assert snapshot["be/src/a.ts"] == b"export const a = 1;\n"  # 작업 트리가 아니라 기준 커밋


# 이미지가 없거나 오래되면 건너뛴다(conftest.py). CI의 runner 이미지 job은 건너뛰지 않고 실패한다.
repo_runner = pytest.mark.repo_runner


@pytest.fixture(scope="module")
def snapshot():
    return repo_snapshot()


@repo_runner
def test_real_repo_copy_loads_policies_and_passes_be_policy_tests(snapshot):
    assert set(REPO_SNAPSHOT) - {"be", "contracts", "data/policies"} <= set(snapshot)
    result, _ = RepoRunner().validate(snapshot)
    assert result.ok, result.feedback()
    assert result.policy_load["ok"] and result.policy_load["counts"]["regulations"] > 0
    assert result.tests_total > 0 and result.tests_failed == 0
    assert errors("validation-result", result.as_dict()) == []


@repo_runner
def test_broken_policy_and_failing_test_come_back_structured(snapshot):
    path = next(p for p in snapshot if p.startswith("data/policies/regulations/"))
    # 정책 원본이 깨지면 BE 시험 수십 개가 함께 실패하고, 실패 목록은 20개까지만 남으며
    # Vitest 보고서는 파일을 경로 순서로 적는다. 새로 넣는 시험 파일은 이름이 맨 앞에 오게 둔다.
    broken = {
        **snapshot,
        path: b"{",
        "be/tests/aa-broken.test.ts": b'import { test, expect } from "vitest";\n'
        b'test("broken", () => expect(1).toBe(2));\n',
    }
    result, _ = RepoRunner().validate(broken)
    assert not result.ok
    relative = path.removeprefix("data/policies/")
    assert any(e.startswith(f"{relative}: JSON 해석 실패") for e in result.policy_load["errors"])
    # 저장소 정책 원본을 읽는 기존 시험도, 새로 넣은 시험도 실패로 돌아온다
    assert result.tests_failed >= 2
    assert any(f["test"] == "broken" for f in result.failures)


@repo_runner
def test_lockfile_that_differs_from_the_image_is_rejected(snapshot):
    drifted = {**snapshot, "pnpm-lock.yaml": snapshot["pnpm-lock.yaml"] + b"\n# drift\n"}
    result, _ = RepoRunner().validate(drifted)
    assert not result.ok and "pnpm-lock.yaml" in result.error
