"""출처별 스냅샷 저장소.

state_dir/<출처 id>/   출처 id는 BE 출처 ID다(ADR-0011)
  state.json        마지막 확인 정보(ETag, Last-Modified, 해시, 시각, 판 날짜)
  latest.txt        정규화한 본문 줄(표 출처는 표 밖의 글)
  latest.rows.json  표 출처의 행
  latest.<ext>      내려받은 원문
  history/          바뀌기 전 버전(<시각>.txt, <시각>.rows.json, <시각>.<ext>)

#324 전에 예전 점검기 출처 ID로 만든 폴더(예: ncd-controlled-substances-list/)는 옮기지 않고 그대로
읽고 쓴다. 출처 ID는 `checker.config.current_source_id`로 지금 ID로 바꾼 뒤, 지금 ID의 폴더가 없고
그 ID로 옮겨진 예전 ID의 폴더가 있으면 그 폴더를 쓴다. 예전 ID로 찾아도 같은 폴더가 나온다.
"""

from __future__ import annotations

import hashlib
import json
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path

from checker.config import current_source_id, former_source_ids


@dataclass
class SourceState:
    url: str
    final_url: str = ""
    etag: str | None = None
    last_modified: str | None = None
    raw_sha256: str = ""
    text_sha256: str = ""
    checked_at: str = ""
    changed_at: str = ""
    edition: str | None = None


@dataclass
class SnapshotVersion:
    """원문 스냅샷 한 버전의 정규화한 본문 줄과(표 출처면) 표 행."""

    lines: list[str]
    rows: list[dict] | None


class SnapshotStore:
    def __init__(self, root: Path) -> None:
        self.root = root

    def _dir(self, source_id: str) -> Path:
        current = current_source_id(source_id)
        folder = self.root / current
        if folder.is_dir():
            return folder
        for old, new in former_source_ids().items():
            if new == current and (self.root / old).is_dir():
                return self.root / old
        return folder

    def load(self, source_id: str) -> tuple[SourceState | None, list[str] | None]:
        folder = self._dir(source_id)
        state_file = folder / "state.json"
        if not state_file.exists():
            return None, None
        state = SourceState(**json.loads(state_file.read_text(encoding="utf-8")))
        text_file = folder / "latest.txt"
        lines = text_file.read_text(encoding="utf-8").split("\n") if text_file.exists() else None
        return state, lines

    def load_rows(self, source_id: str) -> list[dict] | None:
        rows_file = self._dir(source_id) / "latest.rows.json"
        if not rows_file.exists():
            return None
        return json.loads(rows_file.read_text(encoding="utf-8"))

    def load_raw(self, source_id: str, ext: str) -> bytes | None:
        raw_file = self._dir(source_id) / f"latest.{ext}"
        return raw_file.read_bytes() if raw_file.exists() else None

    def find_version(self, source_id: str, raw_sha256: str) -> SnapshotVersion | None:
        """원문 해시(내려받은 원문의 SHA-256)가 같은 버전의 본문 줄과 표 행.

        지금 판이나 history/에서 찾는다.
        """
        state, lines = self.load(source_id)
        if state is None:
            return None
        if state.raw_sha256 == raw_sha256:
            return SnapshotVersion(lines or [], self.load_rows(source_id))
        history = self._dir(source_id) / "history"
        if not history.is_dir():
            return None
        for raw_file in sorted(history.iterdir()):
            if raw_file.name.endswith((".txt", ".rows.json")):
                continue
            if hashlib.sha256(raw_file.read_bytes()).hexdigest() != raw_sha256:
                continue
            stamp = raw_file.name[: -len(raw_file.suffix)]
            text_file, rows_file = history / f"{stamp}.txt", history / f"{stamp}.rows.json"
            return SnapshotVersion(
                text_file.read_text(encoding="utf-8").split("\n") if text_file.exists() else [],
                json.loads(rows_file.read_text(encoding="utf-8")) if rows_file.exists() else None,
            )
        return None

    def versions(self, source_id: str) -> list[dict]:
        """저장한 버전 목록(오래된 것부터): 원문 해시, 저장 시각 표시, 지금 판인지.

        읽기만 한다. history/의 원문은 해시를 다시 계산한다.
        """
        state, _ = self.load(source_id)
        if state is None:
            return []
        found = []
        history = self._dir(source_id) / "history"
        if history.is_dir():
            for raw_file in sorted(history.iterdir()):
                if raw_file.name.endswith((".txt", ".rows.json")):
                    continue
                found.append(
                    {
                        "rawSha256": hashlib.sha256(raw_file.read_bytes()).hexdigest(),
                        "capturedAt": raw_file.name[: -len(raw_file.suffix)],
                        "latest": False,
                    }
                )
        found.append(
            {
                "rawSha256": state.raw_sha256,
                "capturedAt": state.changed_at or state.checked_at,
                "latest": True,
            }
        )
        return found

    def save_check(self, source_id: str, state: SourceState) -> None:
        """본문은 그대로이고 확인 정보만 갱신한다."""
        folder = self._dir(source_id)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "state.json").write_text(
            json.dumps(asdict(state), ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def save_version(
        self,
        source_id: str,
        state: SourceState,
        lines: list[str],
        raw: bytes,
        ext: str,
        rows: list[dict] | None = None,
    ) -> None:
        """새 버전을 저장하고, 이전 버전은 history/로 옮긴다."""
        folder = self._dir(source_id)
        history = folder / "history"
        old_state, _ = self.load(source_id)
        if old_state is not None:
            history.mkdir(parents=True, exist_ok=True)
            stamp = (old_state.changed_at or old_state.checked_at).replace(":", "-")
            for name in ("latest.txt", "latest.rows.json", f"latest.{ext}"):
                src = folder / name
                if src.exists():
                    shutil.move(src, history / name.replace("latest", stamp, 1))
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "latest.txt").write_text("\n".join(lines), encoding="utf-8")
        (folder / f"latest.{ext}").write_bytes(raw)
        if rows is not None:
            (folder / "latest.rows.json").write_text(
                json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8"
            )
        self.save_check(source_id, state)
