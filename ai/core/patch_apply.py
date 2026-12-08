"""이전 수정안의 diff를 기준 커밋 사본에 적용한다(재검증, #190).

모델을 부르지 않고 같은 diff를 `git apply`로 새 기준의 파일에 적용해 바뀐 파일을 돌려준다.
작업 트리와 저장소는 건드리지 않고 임시 폴더만 쓴다. diff가 정책 원본(`data/policies/`) 밖을
바꾸거나 적용되지 않으면 오류다.
"""

from __future__ import annotations

import json
import re
import subprocess
import tempfile
from pathlib import Path

from core.delta_apply import allowed, same_json
from core.delta_v2 import INGREDIENT_GROUPS_REF, REGULATIONS_REF
from core.target import DATA_DIR

_REGULATION = re.compile(rf"{REGULATIONS_REF}/[A-Z]{{2}}/[a-z0-9][a-z0-9-]*\.json")
_GROUP = re.compile(rf"{INGREDIENT_GROUPS_REF}/[a-z0-9][a-z0-9-]*\.json")
_MODE = re.compile(
    r"^(?:(?:new|deleted) file mode 100644|index [0-9a-f]+\.\.[0-9a-f]+(?: 100644)?)$", re.MULTILINE
)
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
        if not new.startswith(f"{DATA_DIR}/") or any(part in ("", ".", "..") for part in parts):
            raise PatchError(f"정책 원본({DATA_DIR}/) 밖을 바꾸는 diff는 재검증하지 않는다: {new}")
        if new not in paths:
            paths.append(new)
    if not paths:
        raise PatchError("diff에서 바뀐 파일을 찾지 못했다")
    return paths


def data_patch_paths(patch: str) -> list[str]:
    """Delta v2가 수정할 수 있는 규정 및 성분군 파일만 허용한다."""
    paths = touched_paths(patch)
    for path in paths:
        if not (_GROUP.fullmatch(path) or _REGULATION.fullmatch(path)):
            raise PatchError(f"DATA 허용 파일 밖을 바꾼다: {path}")
    return paths


def validate_data_patch(base: dict[str, bytes], files: dict[str, bytes | None]) -> None:
    """재검증에서도 DATA 수정안의 대상과 기존 정책의 수정 범위를 제한한다."""
    if not files:
        raise PatchError("diff를 적용해도 정책 파일이 바뀌지 않는다")
    for path, content in files.items():
        group = _GROUP.fullmatch(path) is not None
        original = base.get(path)
        if original is None or content is None:
            continue
        try:
            before, after = json.loads(original), json.loads(content)
        except ValueError as exc:
            raise PatchError(f"정책 파일을 JSON으로 읽을 수 없다: {path}") from exc
        if not isinstance(before, dict) or not isinstance(after, dict):
            raise PatchError(f"정책 파일의 JSON 객체가 필요하다: {path}")
        if same_json(before, after):
            raise PatchError(f"정책 파일의 값이 바뀌지 않는다: {path}")
        _check_fields(before, after, "", path, group)


def _allowed_field(pointer: str, group: bool) -> bool:
    return pointer == "/ingredients" if group else allowed(pointer)


def _check_fields(before, after, pointer: str, path: str, group: bool) -> None:
    if _allowed_field(pointer, group) or same_json(before, after):
        return
    if isinstance(before, dict) and isinstance(after, dict):
        for key in sorted(before.keys() | after.keys()):
            token = key.replace("~", "~0").replace("/", "~1")
            child = f"{pointer}/{token}"
            if key not in before or key not in after:
                if not _allowed_field(child, group):
                    raise PatchError(f"DATA 허용 필드 밖을 바꾼다: {path}{child}")
            else:
                _check_fields(before[key], after[key], child, path, group)
        return
    raise PatchError(f"DATA 허용 필드 밖을 바꾼다: {path}{pointer}")


def apply_patch(base: dict[str, bytes], patch: str) -> dict[str, bytes | None]:
    """기준 사본(base)에 diff를 적용해 바뀐 파일(경로 → 새 내용, 지운 파일은 None)을 돌려준다."""
    paths = touched_paths(patch)
    for line in patch.splitlines():
        if line.startswith(
            ("new file mode ", "deleted file mode ", "index ")
        ) and not _MODE.fullmatch(line):
            raise PatchError("일반 정책 파일의 diff만 재검증할 수 있다")
        if line.startswith(("old mode ", "new mode ", "rename ", "copy ", "GIT binary patch")):
            raise PatchError("파일 속성 또는 바이너리를 바꾸는 diff는 재검증하지 않는다")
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
            if file.is_symlink():
                raise PatchError(f"심볼릭 링크는 재검증할 수 없다: {path}")
            after = file.read_bytes() if file.is_file() else None
            if after != base.get(path):
                changed[path] = after
        return changed
