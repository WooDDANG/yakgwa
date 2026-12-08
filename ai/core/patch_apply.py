"""이전 수정안의 diff를 기준 커밋 사본에 적용한다(재검증, #190).

모델을 부르지 않고 같은 diff를 `git apply`로 새 기준의 파일에 적용해 바뀐 파일을 돌려준다.
작업 트리와 저장소는 건드리지 않고 임시 폴더만 쓴다. diff가 정책 원본(`data/policies/`) 밖을
바꾸거나 적용되지 않으면 오류다.
"""

from __future__ import annotations

import re
import subprocess
import tempfile
from pathlib import Path

from core.target import DATA_DIR

_HEADER = re.compile(r"^diff --git a/(\S+) b/(\S+)$", re.MULTILINE)


class PatchError(ValueError):
    """diff의 형식이나 범위가 틀렸다(재검증할 수 없는 입력)."""


class PatchConflict(Exception):
    """diff가 기준 커밋 사본에 적용되지 않는다. files는 충돌한 파일이다."""

    def __init__(self, files: list[str], detail: str) -> None:
        super().__init__(detail)
        self.files = files
        self.detail = detail


def touched_paths(patch: str) -> list[str]:
    """diff가 바꾸는 파일(저장소 기준 경로). 정책 원본 밖이거나 형식이 틀리면 PatchError."""
    paths = []
    headers = _HEADER.findall(patch)
    if len(headers) != len(re.findall(r"^diff --git ", patch, re.MULTILINE)):
        raise PatchError("파일 이름에 공백이나 따옴표가 있는 diff는 재검증하지 않는다")
    for old, new in headers:
        if old != new:
            raise PatchError(f"파일 이름을 바꾸는 diff는 재검증하지 않는다: {old} -> {new}")
        parts = new.split("/")
        if not new.startswith(f"{DATA_DIR}/") or ".." in parts or "" in parts:
            raise PatchError(f"정책 원본({DATA_DIR}/) 밖을 바꾸는 diff는 재검증하지 않는다: {new}")
        if new not in paths:
            paths.append(new)
    if not paths:
        raise PatchError("diff에서 바뀐 파일을 찾지 못했다")
    return paths


def apply_patch(base: dict[str, bytes], patch: str) -> dict[str, bytes | None]:
    """기준 사본(base)에 diff를 적용해 바뀐 파일(경로 → 새 내용, 지운 파일은 None)을 돌려준다."""
    paths = touched_paths(patch)
    with tempfile.TemporaryDirectory(prefix="yakgwa-revalidate-") as tmp:
        root = Path(tmp)
        for path in paths:
            if path in base:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_bytes(base[path])
        done = subprocess.run(
            ["git", "apply", "--whitespace=nowarn", "-"],
            cwd=root,
            input=patch.encode("utf-8"),
            capture_output=True,
            check=False,
            timeout=60,
        )
        if done.returncode != 0:
            detail = done.stderr.decode("utf-8", "replace")
            errors = [line for line in detail.splitlines() if line.startswith("error:")]
            hit = [p for p in paths if any(p in line for line in errors)]
            raise PatchConflict(hit or paths, "\n".join(errors) or detail.strip())
        changed: dict[str, bytes | None] = {}
        for path in paths:
            file = root / path
            after = file.read_bytes() if file.is_file() else None
            if after != base.get(path):
                changed[path] = after
        return changed
