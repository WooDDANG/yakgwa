"""출처별 스냅샷 저장소.

state_dir/<출처 id>/
  state.json        마지막 확인 정보(ETag, Last-Modified, 해시, 시각, 판 날짜)
  latest.txt        정규화한 본문 줄(표 출처는 표 밖의 글)
  latest.rows.json  표 출처의 행
  latest.<ext>      내려받은 원문
  history/          바뀌기 전 버전(<시각>.txt, <시각>.rows.json, <시각>.<ext>)
"""

from __future__ import annotations

import json
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path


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


class SnapshotStore:
    def __init__(self, root: Path) -> None:
        self.root = root

    def _dir(self, source_id: str) -> Path:
        return self.root / source_id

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
