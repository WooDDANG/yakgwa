"""패치 대상(판단 엔진 코드베이스)의 배치.

팀 AI 계획서 5.2절의 허용 경로를 따른다: 정책 코드(be/src/policies), 정책 시험(be/tests/policies),
정책 데이터(data/policies). 시연용 대상은 ai/demo-target이고, 백엔드가 생기면 저장소 루트를
가리키면 된다. registry.ts는 conditions.json으로 만드는 파일이라 에이전트는 둘 중 목록만 고친다.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import subprocess
import tarfile
from dataclasses import dataclass
from pathlib import Path

AI = Path(__file__).resolve().parents[1]
REPO = AI.parent
DEMO_TARGET = AI / "demo-target"
DEMO_SUBDIR = "ai/demo-target"  # 저장소 기준 데모 대상 경로
LLM_STATE = REPO / "data" / "snapshots" / "_llm"  # 하루 요청 수, 응답 캐시, 키 풀·스케줄러 DB

POLICY_DIR = "be/src/policies"
CONDITIONS_DIR = f"{POLICY_DIR}/conditions"
TESTS_DIR = "be/tests/policies"
CONDITION_TESTS_DIR = f"{TESTS_DIR}/conditions"
DATA_DIR = "data/policies"
MANIFEST = f"{POLICY_DIR}/conditions.json"
REGISTRY = f"{POLICY_DIR}/registry.ts"
TYPES = f"{POLICY_DIR}/types.ts"
# 샌드박스로 복사하는 것: 허용 경로와 시험 설정뿐이다(독립 정답 시험 등은 복사하지 않는다)
SNAPSHOT = ("package.json", "tsconfig.json", POLICY_DIR, TESTS_DIR, DATA_DIR)
CONDITION_TYPE = re.compile(r"[A-Z][A-Z0-9_]{2,39}")
VALUE_KINDS = ("none", "number", "text")


@dataclass(frozen=True)
class ConditionSpec:
    module: str  # conditions/<module>.ts
    value: str  # none(값 없음) · number(숫자와 units의 단위) · text(글)
    units: tuple[str, ...] = ()

    def as_json(self) -> dict:
        return {"module": self.module, "value": self.value, "units": list(self.units)}


def module_name(condition_type: str) -> str:
    """조건 유형 → 처리기 파일 이름(DOCUMENT_MAX_AGE → document_max_age)."""
    if not CONDITION_TYPE.fullmatch(condition_type):
        raise ValueError(
            f"조건 유형 이름이 형식(대문자·숫자·밑줄)에 맞지 않는다: {condition_type!r}"
        )
    return condition_type.lower()


def _camel(module: str) -> str:
    head, *rest = module.split("_")
    return head + "".join(part.capitalize() for part in rest)


def render_registry(conditions: dict[str, ConditionSpec]) -> str:
    """registry.ts 본문. Prettier가 바꾸지 않는 모양(import * as)으로 쓴다."""
    lines = [
        "// 자동 생성 파일: ai/patcher가 conditions.json으로 만든다. 직접 고치지 않는다.",
        'import type { ConditionHandler } from "./types.ts";',
    ]
    names = sorted(conditions)
    for module in sorted(conditions[name].module for name in names):
        lines.append(f'import * as {_camel(module)} from "./conditions/{module}.ts";')
    lines += ["", "export const HANDLERS: Record<string, ConditionHandler> = {"]
    lines += [f"  {name}: {_camel(conditions[name].module)}.handle," for name in names]
    lines += ["};", ""]
    return "\n".join(lines)


class Target:
    """대상 코드베이스 하나. 파일은 저장소 기준 상대 경로(posix)로 다룬다."""

    def __init__(self, root: Path, *, label: str | None = None, commit: str | None = None) -> None:
        """label·commit은 기준 커밋에서 만든 사본이 원래 대상 이름과 커밋을 알리는 값이다."""
        self.root = root.resolve()
        if not (self.root / MANIFEST).is_file():
            raise ValueError(f"판단 엔진이 아니다(없음: {MANIFEST}): {self.root}")
        self.label = label
        self.commit = commit

    @property
    def display(self) -> str:
        """결과에 적는 대상 이름: 저장소 안이면 상대 경로, 밖이면 폴더 이름.

        로컬 절대 경로(사용자 이름이 들어 있다)는 결과에 남기지 않는다.
        """
        if self.label:
            return self.label
        try:
            return self.root.relative_to(REPO).as_posix()
        except ValueError:
            return self.root.name

    def git_commit(self) -> str | None:
        """대상이 Git에 커밋된 그대로면 HEAD 커밋.

        바뀐 파일이나 커밋하지 않은 파일이 있거나 Git 밖이면 None(기준은 대상 지문뿐이다).
        기준 커밋에서 만든 사본이면 그 커밋이다.
        """
        if self.commit:
            return self.commit

        def git(*args: str) -> subprocess.CompletedProcess:
            return subprocess.run(
                ["git", "-C", str(self.root), *args],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )

        try:
            head = git("rev-parse", "HEAD")
            status = git("status", "--porcelain", "--untracked-files=all", "--", ".")
        except (OSError, subprocess.TimeoutExpired):
            return None
        if head.returncode != 0 or status.returncode != 0 or status.stdout.strip():
            return None
        return head.stdout.strip()

    def read(self, path: str) -> str:
        return (self.root / path).read_text(encoding="utf-8")

    def manifest(self) -> dict:
        return json.loads(self.read(MANIFEST))

    def conditions(self) -> dict[str, ConditionSpec]:
        return parse_conditions(self.manifest())

    def policy_path(self, country: str) -> str:
        return f"{DATA_DIR}/{country.lower()}.json"

    def snapshot(self) -> dict[str, bytes]:
        """샌드박스로 보낼 파일(경로 → 내용)."""
        files = {}
        for entry in SNAPSHOT:
            path = self.root / entry
            if path.is_file():
                files[entry] = path.read_bytes()
            elif path.is_dir():
                for child in sorted(path.rglob("*")):
                    if child.is_file() and "node_modules" not in child.parts:
                        files[child.relative_to(self.root).as_posix()] = child.read_bytes()
        return files

    def fingerprint(self) -> str:
        """스냅샷 전체의 해시: 승인할 때 기준 코드가 그사이 바뀌지 않았는지 본다."""
        digest = hashlib.sha256()
        for path, content in sorted(self.snapshot().items()):
            digest.update(path.encode() + b"\0" + hashlib.sha256(content).digest())
        return digest.hexdigest()


class TargetError(Exception):
    """대상 사본을 만들지 못했다(없는 커밋, 그 커밋에 대상이 없음). 실행 오류다."""


def prepare_target(repo: Path, commit: str, dest: Path, subdir: str = DEMO_SUBDIR) -> Target:
    """저장소 repo의 기준 커밋에서 대상(subdir)을 dest에 꺼내 만든 사본을 돌려준다.

    커밋 내용만 읽는다(git archive): repo의 작업 트리·브랜치·인덱스는 바뀌지 않는다.
    없는 커밋이거나 그 커밋에 대상이 없으면 TargetError이고, dest는 남기지 않는다.
    """
    if not commit or commit.startswith("-"):
        raise TargetError(f"기준 커밋 {commit!r}을 찾지 못했다")

    def git(*args: str) -> bytes:
        return subprocess.run(
            ["git", "-C", str(repo), *args], capture_output=True, check=True, timeout=60
        ).stdout

    try:
        sha = git("rev-parse", "--verify", f"{commit}^{{commit}}").decode().strip()
        archive = git("archive", "--format=tar", sha, "--", subdir)
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise TargetError(f"기준 커밋 {commit}을 찾지 못했거나 대상을 꺼낼 수 없다") from exc
    prefix = subdir.rstrip("/") + "/"
    try:
        dest.mkdir(parents=True)
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            members = [
                m for m in tar.getmembers() if m.name.startswith(prefix) and m.name != prefix
            ]
            for member in members:
                member.name = member.name[len(prefix) :]
            tar.extractall(dest, members=members, filter="data")
        return Target(dest, label=subdir, commit=sha)
    except (ValueError, OSError, tarfile.TarError) as exc:
        shutil.rmtree(dest, ignore_errors=True)
        raise TargetError(f"기준 커밋 {commit[:12]}에서 판단 엔진을 꺼내지 못했다: {exc}") from exc


def parse_conditions(manifest: dict) -> dict[str, ConditionSpec]:
    conditions = {}
    for name, spec in manifest["conditions"].items():
        if spec["value"] not in VALUE_KINDS:
            raise ValueError(f"{name}: value는 {VALUE_KINDS} 중 하나여야 한다")
        conditions[name] = ConditionSpec(spec["module"], spec["value"], tuple(spec["units"]))
    return conditions


def render_manifest(manifest: dict, conditions: dict[str, ConditionSpec]) -> str:
    data = {**manifest, "conditions": {name: conditions[name].as_json() for name in conditions}}
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"
