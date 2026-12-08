"""샌드박스 검증(계획서 5.2절 Sandbox Runner): 일회용 Docker 컨테이너에서 서식·타입·시험·대표 판정.

파일을 임시 폴더에 복사하고, 네트워크 없이(--network=none) 읽기 전용 루트·비특권 사용자·메모리와
프로세스 한도로 컨테이너를 띄워 ai/runner/validate.sh를 돌린 뒤 결과만 읽고 지운다. 환경 변수와
비밀값은 넘기지 않는다.

두 가지 검증 컨테이너가 있다.
- DockerRunner: 데모 판단 엔진(ai/demo-target)의 package/tsconfig를 가정한다(시험 시나리오 재현).
- RepoRunner: 수정안이 적용된 실제 저장소 사본을, 저장소 lockfile로 설치한 BE 의존성으로 검증한다
  (정책 적재 검증과 BE 정책 시험, #289). 같은 컨테이너 격리 조건을 쓴다(ADR-0007). 같은 사본으로
  MySQL 없이 대표 입력을 판정하기도 한다(격리 판정 실행, #323).
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

from core.target import AI, REPO

IMAGE = "yakgwa-runner:0.2"
REPO_IMAGE = "yakgwa-repo-runner:0.1"
RUNNER_DIR = AI / "runner"
REPO_DOCKERFILE = RUNNER_DIR / "repo.Dockerfile"
# 실제 저장소 검증 이미지에 붙이는 라벨: 이미지 정의 해시(repo_image_digest)를 담는다(#348)
REPO_IMAGE_LABEL = "org.yakgwa.repo-runner.inputs"
# 실제 저장소 검증 이미지를 정하는 입력(저장소 루트 기준): runner 정의(Dockerfile, 빌드 맥락 목록,
# 검증 스크립트)와 이미지에 들이는 의존성 정의·lockfile·Prisma 설정. repo.Dockerfile.dockerignore가
# 들이는 파일과 같게 둔다. 하나라도 바뀌면 이미지를 다시 만들어야 한다.
REPO_IMAGE_INPUTS = (
    "ai/runner/repo.Dockerfile",
    "ai/runner/repo.Dockerfile.dockerignore",
    "ai/runner/repo-validate.sh",
    "ai/runner/policy-load.mts",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".npmrc",
    "fe/package.json",
    "be/package.json",
    "be/prisma-env.ts",
    "be/prisma7.config.ts",
    "be/prisma",
)
PRETTIERRC = AI.parent / ".prettierrc"
WORKDIR = "/opt/runner/work"
SCRIPTS = "/opt/runner/scripts"
MAX_FEEDBACK_LINES = 25
OUTPUT_TAIL = 4000  # 검증 로그에 남기는 도구 출력의 끝부분(글자)
OUTPUT_FILES = ("prettier.txt", "tsc.txt", "vitest.log", "impact.err")
# Vitest JSON 보고서에서 시험 코드가 스스로 건너뛴 시험의 상태(skip·skipIf·todo). 실패가
# 아니고 시험 수에도 넣지 않는다. 끝나지 않은 시험("pending") 같은 다른 상태는 실패로 센다.
VITEST_NOT_RUN = frozenset({"skipped", "todo"})


@dataclass
class ValidationResult:
    ok: bool
    typecheck_ok: bool = False
    format_ok: bool = True
    tests_total: int = 0
    tests_failed: int = 0
    typecheck_errors: list[str] = field(default_factory=list)
    failures: list[dict] = field(default_factory=list)  # {"test": 이름, "message": 까닭}
    impact: list[dict] | None = None
    seconds: float = 0.0
    error: str | None = None  # 검증 자체를 하지 못함(도커 없음, 시간 초과 등)
    output: dict[str, str] = field(default_factory=dict)  # 도구 출력 끝부분(검증 로그 파일에만)
    # 실제 저장소 검증(RepoRunner)의 정책 적재 검증: {"ok", "files", "counts", "errors"}
    policy_load: dict | None = None

    def as_dict(self) -> dict:
        data = asdict(self)
        data.pop("output")
        if data["policy_load"] is None:
            data.pop("policy_load")  # 데모 판단 엔진 검증 결과의 모양은 그대로 둔다
        return data

    def feedback(self) -> str:
        """모델에게 돌려줄 구조화된 실패 내용(계획서 6.5절의 ACI)."""
        lines = []
        if self.error:
            lines.append(f"- runner: {self.error}")
        if not self.format_ok:
            lines.append("- prettier could not parse a file (syntax error)")
        lines += [f"- tsc: {e}" for e in self.typecheck_errors]
        if self.policy_load is not None:
            lines += [f"- policy load: {e}" for e in self.policy_load.get("errors") or []]
        lines += [f"- test failed: {f['test']}: {f['message']}" for f in self.failures]
        if self.tests_total == 0 and not self.error:
            lines.append("- no tests ran")
        return "\n".join(lines[:MAX_FEEDBACK_LINES])


def stop_containers(prefix: str, docker: str = "docker") -> bool:
    """이름이 prefix로 시작하는 검증 컨테이너를 멈추고, 남은 것이 없음을 확인한다.

    유지보수 실행이 끝나거나 멈출 때 부른다. docker가 없으면 띄운 컨테이너도 없으므로 True,
    docker에 묻지 못하면(데몬이 응답하지 않음) 확인하지 못했으므로 False다.
    """
    if shutil.which(docker) is None:
        return True
    for _ in range(3):
        try:
            found = subprocess.run(
                [docker, "ps", "-q", "--filter", f"name={prefix}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if found.returncode != 0:
                return False
            ids = found.stdout.split()
            if not ids:
                return True
            subprocess.run([docker, "kill", *ids], capture_output=True, check=False, timeout=30)
        except subprocess.TimeoutExpired:
            return False
        time.sleep(0.5)
    return False


class _ContainerRunner:
    # 컨테이너 한도(ADR-0007): 메모리(스왑 없음), CPU, 프로세스 수, 쓰기 가능한 /tmp 크기
    memory = "1g"
    cpus = "2"
    pids = "256"
    tmpfs = "128m"
    build_command = "build-runner"  # 이미지를 만드는 하위 명령(검증 이미지가 없을 때 안내)

    def __init__(
        self,
        image: str = IMAGE,
        timeout: float = 180,
        docker: str = "docker",
        name_prefix: str = "yakgwa-runner-",
    ) -> None:
        self.image = image
        self.timeout = timeout
        self.docker = docker
        self.name_prefix = name_prefix  # 실행마다 다르게 주면 그 실행의 컨테이너만 멈출 수 있다
        self.runs = 0

    def problem(self) -> str | None:
        """검증할 수 없는 까닭(없으면 None)."""
        if shutil.which(self.docker) is None:
            return "docker가 없다"
        found = subprocess.run(
            [self.docker, "image", "inspect", self.image], capture_output=True, check=False
        )
        if found.returncode != 0:
            return f"검증 이미지 {self.image}가 없다(uv run python -m patcher {self.build_command})"
        return None

    def _command(
        self, name: str, mount: str, entrypoint: str | None = None, args: list[str] | None = None
    ) -> list[str]:
        """일회용 컨테이너: 네트워크 없음, 읽기 전용 루트, 권한 제거, 메모리·CPU·프로세스 한도."""
        command = [
            self.docker,
            "run",
            "--rm",
            "--name",
            name,
            "--network",
            "none",
            "--read-only",
            "--tmpfs",
            f"/tmp:rw,size={self.tmpfs}",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--pids-limit",
            self.pids,
            "--memory",
            self.memory,
            "--memory-swap",
            self.memory,
            "--cpus",
            self.cpus,
            "--user",
            f"{os.getuid()}:{os.getgid()}",
            "-v",
            mount,
        ]
        if entrypoint:
            command += ["--entrypoint", entrypoint]
        return [*command, self.image, *(args or [])]

    @staticmethod
    def _failed(message: str, started: float) -> ValidationResult:
        return ValidationResult(
            ok=False, error=message, seconds=round(time.monotonic() - started, 1)
        )


class DockerRunner(_ContainerRunner):
    """데모 대상의 검증과 독립 정답 평가를 실행한다."""

    def validate(
        self, files: dict[str, bytes], format_paths: list[str], cases: list[dict]
    ) -> tuple[ValidationResult, dict[str, bytes]]:
        """files를 검증한다. (결과, 서식을 맞춘 format_paths 파일들)"""
        started = time.monotonic()
        self.runs += 1
        with tempfile.TemporaryDirectory(prefix="yakgwa-runner-") as tmp:
            work = Path(tmp)
            for path, content in files.items():
                out = work / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
            (work / ".prettierrc").write_bytes(PRETTIERRC.read_bytes())
            harness = work / ".harness"
            harness.mkdir()
            (harness / "impact-cases.json").write_text(json.dumps(cases), encoding="utf-8")
            (harness / "format-files.txt").write_text("\n".join(format_paths), encoding="utf-8")
            name = f"{self.name_prefix}{uuid.uuid4().hex[:10]}"
            command = self._command(name, f"{work}:{WORKDIR}:rw")
            try:
                done = subprocess.run(
                    command, capture_output=True, timeout=self.timeout, check=False
                )
            except subprocess.TimeoutExpired:
                subprocess.run([self.docker, "kill", name], capture_output=True, check=False)
                return self._failed(f"{self.timeout:.0f}초 안에 끝나지 않음", started), {}
            if done.returncode != 0:
                tail = done.stderr.decode(errors="replace")[-300:]
                return self._failed(f"컨테이너 오류({done.returncode}): {tail}", started), {}
            result = parse_results(work / ".results")
            result.seconds = round(time.monotonic() - started, 1)
            formatted = {
                path: (work / path).read_bytes() for path in format_paths if (work / path).is_file()
            }
            return result, formatted

    def evaluate(self, files: dict[str, bytes], cases: list[dict]) -> ValidationResult:
        """독립 정답 평가: 판단 엔진과 정책 데이터만 넣고 판정만 낸다.

        일반 검증과 실행 경계를 나눈다. 모델이 쓴 시험, 서식·타입 검사는 돌리지 않는다. 작업 공간과
        평가 입력은 읽기 전용으로 붙이고 결과는 컨테이너의 표준 출력으로만 받으므로, 작업 공간의
        코드가 평가 입력이나 결과 파일을 바꿀 수 없다.
        """
        started = time.monotonic()
        self.runs += 1
        with tempfile.TemporaryDirectory(prefix="yakgwa-eval-") as tmp:
            work = Path(tmp)
            for path, content in files.items():
                out = work / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
            (work / ".harness").mkdir()
            (work / ".harness" / "impact-cases.json").write_text(
                json.dumps(cases), encoding="utf-8"
            )
            name = f"{self.name_prefix}eval-{uuid.uuid4().hex[:10]}"
            command = self._command(
                name, f"{work}:{WORKDIR}:ro", entrypoint="node", args=[f"{SCRIPTS}/impact.mjs"]
            )
            try:
                done = subprocess.run(
                    command, capture_output=True, timeout=self.timeout, check=False
                )
            except subprocess.TimeoutExpired:
                subprocess.run([self.docker, "kill", name], capture_output=True, check=False)
                return self._failed(f"{self.timeout:.0f}초 안에 끝나지 않음", started)
        stderr = done.stderr.decode(errors="replace")
        if done.returncode != 0:
            return self._failed(f"독립 평가 실패({done.returncode}): {stderr[-300:]}", started)
        try:
            impact = json.loads(done.stdout.decode("utf-8"))
        except ValueError:
            return self._failed("독립 평가 결과를 읽지 못함", started)
        error = next((item["error"] for item in impact if item.get("error")), None)
        return ValidationResult(
            ok=error is None,
            typecheck_ok=True,
            impact=impact,
            error=f"판정 중 오류: {error}" if error else None,
            seconds=round(time.monotonic() - started, 1),
            output={"impact.err": stderr[-OUTPUT_TAIL:]} if stderr else {},
        )


def _read(path: Path, default: str = "") -> str:
    return path.read_text(encoding="utf-8", errors="replace") if path.exists() else default


def _tsc_errors(results: Path, typecheck_ok: bool) -> list[str]:
    lines = [line.strip() for line in _read(results / "tsc.txt").splitlines() if "error TS" in line]
    if not typecheck_ok and not lines:
        lines = [_read(results / "tsc.txt")[-300:] or "tsc가 실패했다"]
    return lines


def _vitest(results: Path) -> tuple[int, int, list[dict]]:
    """Vitest JSON 보고서 → (돈 시험 수, 실패 수, 실패 목록). 건너뛴 시험은 세지 않는다."""
    total = failed = 0
    failures = []
    try:
        report = json.loads(_read(results / "vitest.json", "{}"))
    except ValueError:
        report = {}
    for file in report.get("testResults") or []:
        if file.get("status") == "failed" and file.get("message"):
            failures.append(
                {"test": file.get("name", "").split("/work/")[-1], "message": file["message"][:400]}
            )
        for case in file.get("assertionResults") or []:
            if case.get("status") in VITEST_NOT_RUN:
                continue
            total += 1
            if case.get("status") != "passed":
                failed += 1
                message = " ".join(case.get("failureMessages") or [])[:400]
                failures.append({"test": case.get("fullName", ""), "message": message})
    if not report:
        failures.append({"test": "vitest", "message": _read(results / "vitest.log")[-400:]})
    return total, failed, failures


def parse_results(results: Path) -> ValidationResult:
    codes = {
        name: _read(results / f"{name}.code", "").strip()
        for name in ("prettier", "tsc", "vitest", "impact")
    }
    format_ok = codes["prettier"] in ("", "0")
    typecheck_ok = codes["tsc"] == "0"
    tsc_lines = _tsc_errors(results, typecheck_ok)
    total, failed, failures = _vitest(results)
    impact = None
    impact_error = None
    if codes["impact"] == "0":
        try:
            impact = json.loads(_read(results / "impact.json", "null"))
        except ValueError:
            impact_error = "대표 판정 결과를 읽지 못함"
        if impact and any(item.get("error") for item in impact):
            impact_error = "대표 판정 중 오류: " + next(
                i["error"] for i in impact if i.get("error")
            )
    else:
        impact_error = "대표 판정 실패: " + _read(results / "impact.err")[-300:]
    ok = (
        format_ok
        and typecheck_ok
        and codes["vitest"] == "0"
        and total > 0
        and failed == 0
        and impact is not None
        and impact_error is None
    )
    return ValidationResult(
        ok=ok,
        typecheck_ok=typecheck_ok,
        format_ok=format_ok,
        tests_total=total,
        tests_failed=failed,
        typecheck_errors=tsc_lines[:20],
        failures=failures[:20],
        impact=impact,
        error=impact_error,
        output={
            name: _read(results / name)[-OUTPUT_TAIL:]
            for name in OUTPUT_FILES
            if (results / name).exists()
        },
    )


def build_image(image: str = IMAGE) -> int:
    """검증 이미지를 만든다(node:24-slim을 받고 고정한 도구를 설치한다)."""
    return subprocess.run(["docker", "build", "-t", image, str(RUNNER_DIR)], check=False).returncode


# 실제 저장소 사본에 넣는 경로(기준 커밋에 있는 파일만): 의존성 정의, 서식 설정, BE, 정책 원본,
# 공유 계약(BE 계약 시험이 생성물과 fixture를 읽는다). 독립 정답 평가 시험과 환경 변수 파일은 넣지
# 않는다(protected).
REPO_SNAPSHOT = (
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".prettierrc",
    "be",
    "contracts",
    "data/policies",
)
EVALUATION_DIR = "be/tests/evaluation/"


def protected(path: str) -> bool:
    """실제 저장소 사본에 넣을 수 없는 경로: 독립 정답 평가 시험과 .env(예시 파일 제외)."""
    name = path.rsplit("/", 1)[-1]
    env = name == ".env" or (name.startswith(".env.") and name != ".env.example")
    return path.startswith(EVALUATION_DIR) or env


def repo_snapshot(
    root: Path = REPO, revision: str = "HEAD", paths: tuple[str, ...] = REPO_SNAPSHOT
) -> dict[str, bytes]:
    """기준 커밋(revision)의 실제 저장소에서 검증에 필요한 파일만 읽는다(작업 트리는 보지 않는다).

    수정안은 이 사본에 바뀐 파일을 덮어써 만든다: {**repo_snapshot(), **수정안 파일}.
    보호 경로는 내용을 읽지 않고 건너뛴다.
    """

    def git(*args: str, data: bytes | None = None) -> bytes:
        return subprocess.run(
            ["git", "-C", str(root), *args],
            input=data,
            capture_output=True,
            check=True,
            timeout=60,
        ).stdout

    commit = git("rev-parse", "--verify", f"{revision}^{{commit}}").decode().strip()
    listed = git("ls-tree", "-r", "-z", "--name-only", commit, "--", *paths)
    names = [name for name in listed.decode().split("\0") if name and not protected(name)]
    if not names:
        return {}
    # cat-file --batch: 한 프로세스로 모든 파일 내용을 읽는다("<sha> blob <크기>\n<내용>\n")
    out = git("cat-file", "--batch", data="".join(f"{commit}:{n}\n" for n in names).encode())
    files: dict[str, bytes] = {}
    at = 0
    for name in names:
        header_end = out.index(b"\n", at)
        size = int(out[at:header_end].split()[2])
        files[name] = out[header_end + 1 : header_end + 1 + size]
        at = header_end + 1 + size + 1
    return files


class SimulationError(Exception):
    """격리 판정 실행을 하지 못했다(도커 오류, 시간 초과, 진입점 없음 등)."""


# 격리 판정 진입점(#323). 저장소 사본의 BE에 있으므로 기준 커밋의 판단 엔진으로 판정한다.
SIMULATE_ENTRY = "be/src/loaders/simulate-assessments.ts"
# 이미지에 설치한 의존성을 링크하고 진입점을 부른다. 결과는 표준 출력의 JSON 한 줄이다.
ASSESS_SCRIPT = (
    f"ln -sfn /opt/repo/node_modules {WORKDIR}/node_modules"
    f" && ln -sfn /opt/repo/be/node_modules {WORKDIR}/be/node_modules"
    f" && cd {WORKDIR}/be"
    " && HOME=/tmp exec /opt/repo/be/node_modules/.bin/tsx"
    " src/loaders/simulate-assessments.ts"
    " --policies ../data/policies --fixtures ../.harness/fixtures.json"
)


class RepoRunner(_ContainerRunner):
    """수정안이 적용된 실제 저장소 사본을 일회용 컨테이너에서 검증한다(#289).

    이미지(ai/runner/repo.Dockerfile)에 저장소 lockfile로 루트와 BE 의존성을 설치해 두고, 사본의
    lockfile·package.json이 그것과 같은지 먼저 대조한다. 그다음 Prisma Client 생성, BE 타입 검사,
    정책 적재 검증(DB에 쓰지 않는 parsePolicyFiles), BE 정책 시험(루트 test:policy와 같은 범위)을
    돌린다. 공용 격리 조건을 사용하고(ADR-0007), BE 전체를 다루므로 한도만 조금 넉넉하다.
    검증(validate)은 대표 입력 판정을 하지 않는다(impact는 None). 대표 입력 판정은 같은 격리 조건의
    assess가 따로 한다(#323, `patcher.simulation`).
    """

    memory = "2g"
    pids = "512"
    tmpfs = "256m"
    build_command = "build-repo-runner"

    def __init__(
        self,
        image: str = REPO_IMAGE,
        timeout: float = 300,
        docker: str = "docker",
        name_prefix: str = "yakgwa-runner-",
    ) -> None:
        super().__init__(image=image, timeout=timeout, docker=docker, name_prefix=name_prefix)

    def problem(self) -> str | None:
        """검증할 수 없는 까닭(없으면 None). 이미지가 지금 이미지 정의와 다르면 오래된 것이다.

        이미지 라벨(REPO_IMAGE_LABEL)을 지금 작업 트리의 이미지 정의 해시와 대조한다. 라벨이 없는
        이미지(해시 도입 전에 만든 것)도 오래된 것으로 본다.
        """
        missing = super().problem()
        if missing is not None:
            return missing
        template = f'{{{{index .Config.Labels "{REPO_IMAGE_LABEL}"}}}}'
        found = subprocess.run(
            [self.docker, "image", "inspect", "--format", template, self.image],
            capture_output=True,
            text=True,
            check=False,
        )
        built = found.stdout.strip() if found.returncode == 0 else ""
        expected = repo_image_digest()
        if built != expected:
            return (
                f"검증 이미지 {self.image}가 지금 저장소의 이미지 정의(lockfile·runner)와 다르다"
                f"(이미지 {built if built and built != '<no value>' else '라벨 없음'},"
                f" 지금 {expected}). 다시 빌드하라(uv run python -m patcher {self.build_command})"
            )
        return None

    def validate(
        self,
        files: dict[str, bytes],
        format_paths: list[str] | tuple[str, ...] = (),
        cases: list[dict] | tuple[dict, ...] = (),
    ) -> tuple[ValidationResult, dict[str, bytes]]:
        """files(수정안이 적용된 저장소 사본)를 검증한다. (결과, 서식을 맞춘 format_paths 파일들)

        cases는 DockerRunner와 호출 모양을 맞추려고 받을 뿐 쓰지 않는다.
        """
        started = time.monotonic()
        self.runs += 1
        blocked = sorted(path for path in files if protected(path))
        if blocked:
            message = f"보호 경로는 사본에 넣을 수 없다: {', '.join(blocked)}"
            return self._failed(message, started), {}
        with tempfile.TemporaryDirectory(prefix="yakgwa-repo-runner-") as tmp:
            work = Path(tmp)
            for path, content in files.items():
                out = work / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
            harness = work / ".harness"
            harness.mkdir()
            (harness / "format-files.txt").write_text("\n".join(format_paths), encoding="utf-8")
            name = f"{self.name_prefix}repo-{uuid.uuid4().hex[:10]}"
            command = self._command(name, f"{work}:{WORKDIR}:rw")
            try:
                done = subprocess.run(
                    command, capture_output=True, timeout=self.timeout, check=False
                )
            except subprocess.TimeoutExpired:
                subprocess.run([self.docker, "kill", name], capture_output=True, check=False)
                return self._failed(f"{self.timeout:.0f}초 안에 끝나지 않음", started), {}
            if done.returncode != 0:
                tail = done.stderr.decode(errors="replace")[-300:]
                return self._failed(f"컨테이너 오류({done.returncode}): {tail}", started), {}
            result = parse_repo_results(work / ".results")
            result.seconds = round(time.monotonic() - started, 1)
            formatted = {
                path: (work / path).read_bytes() for path in format_paths if (work / path).is_file()
            }
            return result, formatted

    def evaluate(self, files: dict[str, bytes], cases: list[dict]) -> ValidationResult:
        """실제 BE의 독립 정답 평가는 아직 없다(데모 판단 엔진 전용)."""
        raise NotImplementedError("실제 저장소 대상의 독립 정답 평가는 RepoRunner에 없다")

    def assess(self, files: dict[str, bytes], fixtures: list[dict]) -> dict:
        """저장소 사본(files)의 정책 원본으로 대표 입력을 판정한다(격리 판정 실행, #323).

        사본의 BE 격리 판정 진입점(`be/src/loaders/simulate-assessments.ts`)을 검증과 같은 격리
        조건(네트워크 없음, 환경 변수·비밀값 없음)으로 돌린다. MySQL을 쓰지 않는다. 대표 입력은
        BE 형식(`SimulationFixture`)이다. 진입점의 보고서 {"ok", "results"} 또는 {"ok": false,
        "errors"}(정책 원본 검증 실패)를 돌려주고, 판정하지 못하면 SimulationError를 던진다.
        """
        blocked = sorted(path for path in files if protected(path))
        if blocked:
            raise SimulationError(f"보호 경로는 사본에 넣을 수 없다: {', '.join(blocked)}")
        if SIMULATE_ENTRY not in files:
            raise SimulationError(f"저장소 사본에 격리 판정 진입점({SIMULATE_ENTRY})이 없다")
        self.runs += 1
        with tempfile.TemporaryDirectory(prefix="yakgwa-repo-assess-") as tmp:
            work = Path(tmp)
            for path, content in files.items():
                out = work / path
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(content)
            (work / ".harness").mkdir()
            (work / ".harness" / "fixtures.json").write_text(
                json.dumps(fixtures, ensure_ascii=False), encoding="utf-8"
            )
            name = f"{self.name_prefix}assess-{uuid.uuid4().hex[:10]}"
            command = self._command(
                name, f"{work}:{WORKDIR}:rw", entrypoint="sh", args=["-c", ASSESS_SCRIPT]
            )
            try:
                done = subprocess.run(
                    command, capture_output=True, timeout=self.timeout, check=False
                )
            except subprocess.TimeoutExpired as exc:
                subprocess.run([self.docker, "kill", name], capture_output=True, check=False)
                raise SimulationError(f"{self.timeout:.0f}초 안에 끝나지 않음") from exc
        if done.returncode != 0:
            tail = done.stderr.decode(errors="replace")[-300:]
            raise SimulationError(f"격리 판정 실행 실패({done.returncode}): {tail}")
        try:
            report = json.loads(done.stdout.decode("utf-8"))
        except ValueError as exc:
            raise SimulationError("격리 판정 결과를 읽지 못함") from exc
        if not isinstance(report, dict) or "ok" not in report:
            raise SimulationError("격리 판정 결과의 형식이 다르다")
        return report


REPO_OUTPUT_FILES = (
    "deps.txt",
    "prettier.txt",
    "generate.txt",
    "tsc.txt",
    "policy-load.err",
    "vitest.log",
)


def _policy_load(results: Path, code: str) -> dict:
    """정책 적재 검증 결과: {"ok", "files", "counts", "errors"}."""
    try:
        report = json.loads(_read(results / "policy-load.json", "null"))
    except ValueError:
        report = None
    if code == "0" and isinstance(report, dict) and "ok" in report:
        return {
            "ok": bool(report["ok"]),
            "files": int(report.get("files") or 0),
            "counts": report.get("counts"),
            "errors": [str(e)[:400] for e in report.get("errors") or []][:20],
        }
    message = _read(results / "policy-load.err")[:400].strip() or "정책 적재 검증을 실행하지 못함"
    return {"ok": False, "files": 0, "counts": None, "errors": [message]}


def parse_repo_results(results: Path) -> ValidationResult:
    """repo-validate.sh가 남긴 .results/ → 검증 결과. 실패는 단계별로 구조화한다."""
    codes = {
        name: _read(results / f"{name}.code", "").strip()
        for name in ("deps", "prettier", "generate", "tsc", "policy-load", "vitest")
    }
    errors = []
    if codes["deps"] != "0":
        changed = ", ".join(_read(results / "deps.txt").split()) or "대조하지 못함"
        errors.append(
            f"의존성 정의가 검증 이미지와 다르다({changed}): 이미지를 다시 만들거나 "
            "의존성 변경은 사람이 검토한다"
        )
    if codes["generate"] != "0":
        errors.append("Prisma Client 생성 실패: " + _read(results / "generate.txt")[-300:])
    format_ok = codes["prettier"] in ("", "0")
    typecheck_ok = codes["tsc"] == "0"
    policy_load = _policy_load(results, codes["policy-load"])
    total, failed, failures = _vitest(results)
    ok = (
        not errors
        and format_ok
        and typecheck_ok
        and policy_load["ok"]
        and codes["vitest"] == "0"
        and total > 0
        and failed == 0
    )
    return ValidationResult(
        ok=ok,
        typecheck_ok=typecheck_ok,
        format_ok=format_ok,
        tests_total=total,
        tests_failed=failed,
        typecheck_errors=_tsc_errors(results, typecheck_ok)[:20],
        failures=failures[:20],
        impact=None,
        error="; ".join(errors) or None,
        policy_load=policy_load,
        output={
            name: _read(results / name)[-OUTPUT_TAIL:]
            for name in REPO_OUTPUT_FILES
            if (results / name).exists()
        },
    )


def repo_image_digest(root: Path = REPO, inputs: tuple[str, ...] = REPO_IMAGE_INPUTS) -> str:
    """실제 저장소 검증 이미지 정의의 해시(sha256 앞 16자리): 입력 파일의 경로와 내용으로 만든다.

    작업 트리의 파일을 읽는다(docker build가 들이는 것과 같다). 없는 입력은 없다는 사실을
    해시에 넣는다.
    """
    digest = hashlib.sha256()
    for name in inputs:
        path = root / name
        files = sorted(p for p in path.rglob("*") if p.is_file()) if path.is_dir() else [path]
        for file in files:
            relative = file.relative_to(root).as_posix()
            content = file.read_bytes() if file.is_file() else b"<missing>"
            digest.update(f"{relative}\0{len(content)}\0".encode())
            digest.update(content)
    return digest.hexdigest()[:16]


def build_repo_image(image: str = REPO_IMAGE, root: Path = REPO) -> int:
    """실제 저장소 검증 이미지를 만든다(빌드 맥락은 저장소 루트, lockfile로 의존성을 설치한다).

    이미지 정의 해시를 라벨(REPO_IMAGE_LABEL)로 붙여, 오래된 이미지를 RepoRunner.problem()이
    알아본다.
    """
    label = f"{REPO_IMAGE_LABEL}={repo_image_digest(root)}"
    command = ["docker", "build", "-f", str(REPO_DOCKERFILE), "--label", label, "-t", image]
    return subprocess.run([*command, str(root)], check=False).returncode
