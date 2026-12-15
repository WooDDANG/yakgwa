"""저장소와 정책 원본의 기본 경로 배치."""

from __future__ import annotations

import subprocess
from pathlib import Path

AI = Path(__file__).resolve().parents[1]
REPO = AI.parent
LLM_STATE = REPO / "data" / "snapshots" / "_llm"  # 하루 요청 수, 키 풀·스케줄러 DB
DATA_DIR = "data/policies"

# 실행이 읽는 저장소 사본에 넣는 경로(기준 커밋에 있는 파일만): 의존성 정의, 서식 설정, BE,
# 정책 원본, 공유 계약. 독립 정답 평가 시험과 환경 변수 파일은 넣지 않는다(protected).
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
    """기준 커밋(revision)의 실제 저장소에서 실행에 필요한 파일만 읽는다(작업 트리는 보지 않는다).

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
