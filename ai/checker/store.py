"""출처별 스냅샷 저장소.

state_dir/<출처 id>/   출처 id는 BE 출처 ID다(ADR-0011)
  state.json        마지막 확인 정보(ETag, Last-Modified, 해시, 시각, 판 날짜)
  latest.txt        정규화한 본문 줄(표 출처는 표 밖의 글)
  latest.rows.json  표 출처의 행
  latest.<ext>      내려받은 원문
  history/          바뀌기 전 버전(<시각>.txt, <시각>.rows.json, <시각>.<ext>, <시각>.state.json)

history/의 `<시각>.state.json`은 그 버전이 지금 판이던 때의 확인 정보(HTTP Last-Modified, 판 날짜,
수집 시각)다. #325 전에 옮긴 버전에는 없고, 그런 버전의 수집 시점은 파일 이름의 시각으로 안다.

#324 전에 예전 점검기 출처 ID로 만든 폴더(예: ncd-controlled-substances-list/)는 옮기지 않고 그대로
읽고 쓴다. 출처 ID는 출처 directory(`checker.source_directory`)로 지금 ID로 바꾼 뒤, 지금 ID의
폴더가 없고 그 ID로 옮겨진 예전 ID의 폴더가 있으면 그 폴더를 쓴다. 예전 ID로 찾아도 같은 폴더가
나온다. 이 폴더 처리는 저장소 안에만 둔다. 호출자는 출처 ID만 넘긴다.

다시 쓰인 ID(sources.toml의 `[reused_ids]`, 예: mhlw-personal-import)의 폴더는 예전 점검기가 다른
문서(일문 안내)를 저장했을 수 있다. 그래서 그 폴더가 어느 문서인지 state.json의 `url`로 가린다.
- 주소가 예전 문서(BE 출처 목록의 mhlw-personal-import-ja 주소)이면 그 폴더는 예전 문서의 것이다.
  mhlw-personal-import-ja/ 폴더가 없으면 일문 안내는 그 폴더를 그대로 읽고 쓴다.
- 지금 문서(영문 안내)는 그 폴더를 읽지 않는다(아직 저장한 판이 없는 것과 같다). 처음 저장할 때만
  그 폴더를 mhlw-personal-import-ja/로 옮기고 자기 폴더를 새로 만든다. 읽기만 하는 곳(연구 도구)은
  폴더를 옮기지 않는다. 두 폴더가 모두 있으면 옮기지 않고 실패한다(사람이 정리한다).
- 지금 문서로 원문 해시(SHA-256)를 찾다가 없으면 예전 문서의 스냅샷에서도 찾는다. 예전 ID로
  일문 안내를 가리킨 Delta v2 근거는 원문 해시로 같은 스냅샷을 찾는다.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import shutil
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

from checker.source_directory import SourceDirectory, SourceEntry, default_directory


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
    """원문 스냅샷 한 버전의 정규화한 본문 줄과(표 출처면) 표 행, 그 버전의 문서 정보."""

    lines: list[str]
    rows: list[dict] | None
    raw: bytes | None = None  # 내려받은 원문
    ext: str | None = None  # 원문 형식(html, pdf)
    last_modified: str | None = None  # 받을 때의 HTTP Last-Modified
    edition: str | None = None  # 표에 적힌 판 날짜(YYYY-MM-DD)
    collected_at: str = ""  # 이 버전을 처음 수집한 시각(UTC ISO 8601이나 history/ 파일 이름의 시각)


_META_FILES = (".txt", ".rows.json", ".state.json")
_SHA256 = re.compile(r"[0-9a-f]{64}")


def is_sha256(value: str) -> bool:
    """소문자 16진수 64자인가(경로 문자를 담을 수 없는 형식)."""
    return _SHA256.fullmatch(value) is not None


class SnapshotStore:
    def __init__(self, root: Path, sources: SourceDirectory | None = None) -> None:
        self.root = root
        self._sources = sources

    @property
    def sources(self) -> SourceDirectory:
        return self._sources if self._sources is not None else default_directory()

    def _entry(self, source_id: str) -> SourceEntry | None:
        return self.sources.resolve(source_id)

    def _holds_former_document(self, reused_id: str) -> bool:
        """다시 쓰인 ID의 폴더에 예전 점검기가 저장한 다른 문서가 있는가(state.json의 주소로)."""
        entry = self._entry(reused_id)
        former = self._entry(entry.formerly) if entry and entry.formerly else None
        state_file = self.root / reused_id / "state.json"
        if former is None or not state_file.is_file():
            return False
        url = json.loads(state_file.read_text(encoding="utf-8")).get("url")
        return url is not None and url == former.record.url

    def _dir(self, source_id: str) -> Path | None:
        """출처의 폴더.

        None은 그 이름의 폴더를 예전 문서가 쓰고 있어 이 출처의 판이 아직 없다는 뜻이다.
        """
        current = self.sources.current_id(source_id)
        entry = self._entry(current)
        folder = self.root / current
        if folder.is_dir():
            return None if self._holds_former_document(current) else folder
        for old in entry.former_ids if entry else ():
            if (self.root / old).is_dir():
                return self.root / old
        if entry and entry.reused_id and self._holds_former_document(entry.reused_id):
            return self.root / entry.reused_id
        return folder

    def _write_dir(self, source_id: str) -> Path:
        """저장할 폴더. 다시 쓰인 ID의 폴더에 예전 문서가 있으면 그 문서의 지금 ID 폴더로 옮긴다."""
        folder = self._dir(source_id)
        if folder is not None:
            return folder
        current = self.sources.current_id(source_id)
        entry = self._entry(current)
        assert entry is not None and entry.formerly is not None
        former = self.root / entry.formerly
        if former.exists():
            raise RuntimeError(
                f"원문 스냅샷 폴더 {current}/에 예전 문서가 있고 {former.name}/도 있어"
                " 옮기지 못한다. 사람이 두 폴더를 정리한다"
            )
        (self.root / current).rename(former)
        return self.root / current

    def load(self, source_id: str) -> tuple[SourceState | None, list[str] | None]:
        folder = self._dir(source_id)
        if folder is None:
            return None, None
        state_file = folder / "state.json"
        if not state_file.exists():
            return None, None
        state = SourceState(**json.loads(state_file.read_text(encoding="utf-8")))
        text_file = folder / "latest.txt"
        lines = text_file.read_text(encoding="utf-8").split("\n") if text_file.exists() else None
        return state, lines

    def _folder(self, source_id: str) -> Path:
        """state.json을 읽은 뒤에 쓴다(이때는 폴더가 있다)."""
        folder = self._dir(source_id)
        assert folder is not None
        return folder

    def load_rows(self, source_id: str) -> list[dict] | None:
        folder = self._dir(source_id)
        if folder is None:
            return None
        rows_file = folder / "latest.rows.json"
        if not rows_file.exists():
            return None
        return json.loads(rows_file.read_text(encoding="utf-8"))

    def load_raw(self, source_id: str, ext: str) -> bytes | None:
        folder = self._dir(source_id)
        if folder is None:
            return None
        raw_file = folder / f"latest.{ext}"
        return raw_file.read_bytes() if raw_file.exists() else None

    def find_version(self, source_id: str, raw_sha256: str) -> SnapshotVersion | None:
        """원문 해시(내려받은 원문의 SHA-256)가 같은 버전의 본문 줄과 표 행.

        지금 판이나 history/에서 찾는다. 다시 쓰인 ID는 예전 문서의 스냅샷에서도 찾는다.
        """
        found = self._find_version(source_id, raw_sha256)
        entry = self._entry(source_id)
        if found is None and entry is not None and entry.formerly is not None:
            return self._find_version(entry.formerly, raw_sha256)
        return found

    def _find_version(self, source_id: str, raw_sha256: str) -> SnapshotVersion | None:
        state, lines = self.load(source_id)
        if state is None:
            return None
        folder = self._folder(source_id)
        if state.raw_sha256 == raw_sha256:
            raw_file = next(
                (f for f in sorted(folder.glob("latest.*")) if not f.name.endswith(_META_FILES)),
                None,
            )
            return SnapshotVersion(
                lines or [],
                self.load_rows(source_id),
                raw=raw_file.read_bytes() if raw_file else None,
                ext=raw_file.suffix[1:] if raw_file else None,
                last_modified=state.last_modified,
                edition=state.edition,
                collected_at=state.changed_at or state.checked_at,
            )
        history = folder / "history"
        if not history.is_dir():
            return None
        for raw_file in sorted(history.iterdir()):
            if raw_file.name.endswith(_META_FILES):
                continue
            raw = raw_file.read_bytes()
            if hashlib.sha256(raw).hexdigest() != raw_sha256:
                continue
            stamp = raw_file.name[: -len(raw_file.suffix)]
            text_file, rows_file = history / f"{stamp}.txt", history / f"{stamp}.rows.json"
            state_file = history / f"{stamp}.state.json"
            old = (
                SourceState(**json.loads(state_file.read_text(encoding="utf-8")))
                if state_file.exists()
                else None
            )
            return SnapshotVersion(
                text_file.read_text(encoding="utf-8").split("\n") if text_file.exists() else [],
                json.loads(rows_file.read_text(encoding="utf-8")) if rows_file.exists() else None,
                raw=raw,
                ext=raw_file.suffix[1:],
                last_modified=old.last_modified if old else None,
                edition=old.edition if old else None,
                collected_at=(old.changed_at or old.checked_at) if old else stamp,
            )
        return None

    def find_raw(self, raw_sha256: str) -> tuple[bytes, str] | None:
        """원문 해시(SHA-256, 소문자 16진수 64자)가 같은 원문의 바이트와 형식(html, pdf).

        모든 출처의 폴더에서 지금 판과 history/를 찾는다(읽기만 한다). 해시는 저장된 바이트로 다시
        계산해 맞는 것만 돌려주므로, 파일이 바뀌었으면 없는 것으로 본다. 해시 형식이 아니면
        폴더를 읽지 않고 None이다. `_`로 시작하는 폴더(`_llm` 등)는 출처가 아니라 건너뛴다.
        """
        if not is_sha256(raw_sha256) or not self.root.is_dir():
            return None
        for folder in sorted(self.root.iterdir()):
            if folder.name.startswith("_") or not folder.is_dir():
                continue
            candidates = [
                f for f in sorted(folder.glob("latest.*")) if not f.name.endswith(_META_FILES)
            ]
            history = folder / "history"
            if history.is_dir():
                candidates += [
                    f for f in sorted(history.iterdir()) if not f.name.endswith(_META_FILES)
                ]
            for raw_file in candidates:
                if not raw_file.is_file():
                    continue
                raw = raw_file.read_bytes()
                if hashlib.sha256(raw).hexdigest() == raw_sha256:
                    return raw, raw_file.suffix[1:]
        return None

    def versions(self, source_id: str) -> list[dict]:
        """저장한 버전 목록(오래된 것부터): 원문 해시, 저장 시각 표시, 지금 판인지.

        읽기만 한다. history/의 원문은 해시를 다시 계산한다.
        """
        state, _ = self.load(source_id)
        if state is None:
            return []
        found = []
        history = self._folder(source_id) / "history"
        if history.is_dir():
            for raw_file in sorted(history.iterdir()):
                if raw_file.name.endswith(_META_FILES):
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

    @contextmanager
    def _locked(self, source_id: str):
        """같은 출처를 동시에 저장하는 실행 프로세스끼리 차례로 저장하게 한다."""
        folder = self._write_dir(source_id)
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield folder

    @staticmethod
    def _write(path: Path, data: str | bytes) -> None:
        """읽는 쪽이 반쯤 쓴 파일을 보지 않도록 임시 파일에 쓴 뒤 바꾼다."""
        temp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
        if isinstance(data, bytes):
            temp.write_bytes(data)
        else:
            temp.write_text(data, encoding="utf-8")
        temp.replace(path)

    def save_check(self, source_id: str, state: SourceState) -> None:
        """본문은 그대로이고 확인 정보만 갱신한다."""
        with self._locked(source_id) as folder:
            self._write(
                folder / "state.json", json.dumps(asdict(state), ensure_ascii=False, indent=2)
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
        with self._locked(source_id) as folder:
            history = folder / "history"
            old_state, _ = self.load(source_id)
            if old_state is not None:
                history.mkdir(parents=True, exist_ok=True)
                stamp = (old_state.changed_at or old_state.checked_at).replace(":", "-")
                for name in ("latest.txt", "latest.rows.json", f"latest.{ext}"):
                    src = folder / name
                    if src.exists():
                        shutil.move(src, history / name.replace("latest", stamp, 1))
                # 옮긴 버전의 문서 정보(Last-Modified·판 날짜·수집 시각)도 남긴다(#325)
                self._write(
                    history / f"{stamp}.state.json",
                    json.dumps(asdict(old_state), ensure_ascii=False, indent=2),
                )
            self._write(folder / "latest.txt", "\n".join(lines))
            self._write(folder / f"latest.{ext}", raw)
            if rows is not None:
                self._write(
                    folder / "latest.rows.json", json.dumps(rows, ensure_ascii=False, indent=1)
                )
            self._write(
                folder / "state.json", json.dumps(asdict(state), ensure_ascii=False, indent=2)
            )
