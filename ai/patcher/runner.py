"""샌드박스 검증(계획서 5.2절 Sandbox Runner): 일회용 Docker 컨테이너에서 서식·타입·시험·대표 판정.

파일을 임시 폴더에 복사하고, 네트워크 없이(--network=none) 읽기 전용 루트·비특권 사용자·메모리와
프로세스 한도로 컨테이너를 띄워 ai/runner/validate.sh를 돌린 뒤 결과만 읽고 지운다. 환경 변수와
비밀값은 넘기지 않는다.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

from patcher.target import AI

IMAGE = "yakgwa-runner:0.2"
RUNNER_DIR = AI / "runner"
PRETTIERRC = AI.parent / ".prettierrc"
WORKDIR = "/opt/runner/work"
SCRIPTS = "/opt/runner/scripts"
MAX_FEEDBACK_LINES = 25
OUTPUT_TAIL = 4000  # 검증 로그에 남기는 도구 출력의 끝부분(글자)
OUTPUT_FILES = ("prettier.txt", "tsc.txt", "vitest.log", "impact.err")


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

    def as_dict(self) -> dict:
        data = asdict(self)
        data.pop("output")
        return data

    def feedback(self) -> str:
        """모델에게 돌려줄 구조화된 실패 내용(계획서 6.5절의 ACI)."""
        lines = []
        if self.error:
            lines.append(f"- runner: {self.error}")
        if not self.format_ok:
            lines.append("- prettier could not parse a file (syntax error)")
        lines += [f"- tsc: {e}" for e in self.typecheck_errors]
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


class DockerRunner:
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
            return f"검증 이미지 {self.image}가 없다(uv run python -m patcher build-runner)"
        return None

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
            "/tmp:rw,size=128m",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--pids-limit",
            "256",
            "--memory",
            "1g",
            "--memory-swap",
            "1g",
            "--cpus",
            "2",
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


def _read(path: Path, default: str = "") -> str:
    return path.read_text(encoding="utf-8", errors="replace") if path.exists() else default


def parse_results(results: Path) -> ValidationResult:
    codes = {
        name: _read(results / f"{name}.code", "").strip()
        for name in ("prettier", "tsc", "vitest", "impact")
    }
    format_ok = codes["prettier"] in ("", "0")
    tsc_lines = [
        line.strip() for line in _read(results / "tsc.txt").splitlines() if "error TS" in line
    ]
    typecheck_ok = codes["tsc"] == "0"
    if not typecheck_ok and not tsc_lines:
        tsc_lines = [_read(results / "tsc.txt")[-300:] or "tsc가 실패했다"]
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
            total += 1
            if case.get("status") != "passed":
                failed += 1
                message = " ".join(case.get("failureMessages") or [])[:400]
                failures.append({"test": case.get("fullName", ""), "message": message})
    if not report:
        failures.append({"test": "vitest", "message": _read(results / "vitest.log")[-400:]})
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
