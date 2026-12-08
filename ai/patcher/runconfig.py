"""유지보수 실행의 서버 설정: 원문 스냅샷 폴더와 공식 출처 수집 방식(#370).

값은 서버 환경(환경 변수와 저장소 루트의 환경 파일)에서만 읽는다. 요청 본문(PatchRequest 계약)에는
이 설정이 없고, 요청에 넣으면 계약 검사가 거절한다.

- `YAKGWA_SNAPSHOT_DIR`: 원문 스냅샷 폴더. 없으면 저장소의 `data/snapshots/`. 상대 경로는
  저장소 루트 기준이다.
- `YAKGWA_COLLECT_MODE`: `live`(기본, 실제 공식 URL에 접속) 또는 `replay`(보관본 재생, 공식
  URL에 접속하지 않는다).
- `YAKGWA_REPLAY_DIR`: 재생 모드가 읽는 보관본 폴더. 재생 모드에서는 필수다. 폴더 안
  `<출처 ID>.html`·`<출처 ID>.pdf`(뒤에 `.gz`를 붙여 압축해도 된다)가 그 출처의 "공식 페이지"다.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from patcher.backend import RunError

SNAPSHOT_DIR_ENV = "YAKGWA_SNAPSHOT_DIR"
COLLECT_MODE_ENV = "YAKGWA_COLLECT_MODE"
REPLAY_DIR_ENV = "YAKGWA_REPLAY_DIR"
LIVE, REPLAY = "live", "replay"


class ConfigError(RunError):
    """서버 설정이 틀렸다(실행 오류)."""


@dataclass(frozen=True)
class RunConfig:
    snapshot_dir: Path
    collect_mode: str = LIVE
    replay_dir: Path | None = None

    @classmethod
    def from_env(cls, env: Mapping[str, str], repo: Path) -> RunConfig:
        def path(name: str) -> Path | None:
            value = env.get(name, "").strip()
            if not value:
                return None
            given = Path(value).expanduser()
            return given if given.is_absolute() else repo / given

        mode = env.get(COLLECT_MODE_ENV, "").strip().lower() or LIVE
        if mode not in (LIVE, REPLAY):
            raise ConfigError(f"{COLLECT_MODE_ENV}는 {LIVE} 또는 {REPLAY}여야 한다: {mode}")
        replay_dir = path(REPLAY_DIR_ENV)
        if mode == REPLAY and replay_dir is None:
            raise ConfigError(f"{COLLECT_MODE_ENV}={REPLAY}이면 {REPLAY_DIR_ENV}가 필요하다")
        if mode == REPLAY and not replay_dir.is_dir():
            # 없는 폴더로 시작하면 모든 출처가 404가 되어 원인을 찾기 어렵다
            raise ConfigError(f"{REPLAY_DIR_ENV}가 가리키는 폴더가 없다: {replay_dir}")
        return cls(path(SNAPSHOT_DIR_ENV) or repo / "data" / "snapshots", mode, replay_dir)
