"""보관본 재생용 AI 실행 API를 실제 HTTP 서버로 띄운다(#389, 상위 #364).

BE 시험(`be/tests/maintenance-e2e.test.ts`)이 자식 프로세스로 부른다. test_replay_run.py와 같은 장치
(보관본 재생 수집, 정해 둔 답을 주는 가짜 모델, 검증 대역, 정책 원본 사본 저장소)를
시험 전용 폴더에 만들고, 실행 API를 uvicorn으로 연다. 네트워크·Docker·LLM 키 없이 돈다.

    uv run python tests/replay_server.py <작업 폴더>

- 환경 변수 `AI_INTERNAL_TOKEN`(필수): BE와 같은 내부 토큰
- 환경 변수 `BE_INTERNAL_URL`(선택): 알림을 보낼 BE 주소. 없으면 알림을 보내지 않는다
- 작업 폴더 아래 `archive/`에 `<출처 ID>.html`을 넣으면 그 판이 공식 페이지로 수집된다.
  `snapshots/`(기준 스냅샷), `runs/`(실행 폴더), `repo/`(정책 원본 사본)도 이 안에 만든다.
- 뜬 주소와 기준 커밋을 `{"url": ..., "base_commit": ...}` 한 줄로 표준 출력에 낸다.
"""

import json
import os
import shutil
import socket
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # api, checker 등(ai/)
sys.path.insert(0, str(Path(__file__).resolve().parent))  # 시험 도우미

import uvicorn  # noqa: E402
from test_delta_apply import POLICIES, Recorder, git  # noqa: E402
from test_english_import_guide import OTHER_DRUGS  # noqa: E402
from test_replay_run import FakeModel  # noqa: E402
from test_triage import item  # noqa: E402

from api import worker  # noqa: E402
from api.app import create_app  # noqa: E402
from api.notify import RunNotifier  # noqa: E402
from api.runs import RunManager  # noqa: E402
from checker.store import SnapshotStore  # noqa: E402
from patcher.backend import BackendHarness  # noqa: E402
from patcher.runconfig import COLLECT_MODE_ENV, REPLAY_DIR_ENV, SNAPSHOT_DIR_ENV  # noqa: E402


class ThreadRun:
    """유지보수 실행을 별도 스레드에서 하는 프로세스 대역(끝나기 전에는 poll이 None)."""

    def __init__(self, folder, make_backend):
        self._code: int | None = None
        self._thread = threading.Thread(target=self._run, args=(folder, make_backend), daemon=True)
        self._thread.start()

    def _run(self, folder, make_backend):
        try:
            worker.run(folder, None, make_backend)
            self._code = 0
        except Exception:
            import traceback

            traceback.print_exc()
            self._code = 1

    def poll(self):
        return self._code

    def kill(self):
        pass


def main(workdir: Path) -> None:
    archive, snapshots = workdir / "archive", workdir / "snapshots"
    archive.mkdir(parents=True, exist_ok=True)
    root = workdir / "repo"
    shutil.copytree(POLICIES, root / "data" / "policies")
    git(root, "init", "-q")
    git(root, "add", ".")
    git(root, "commit", "-q", "-m", "base")
    base_commit = git(root, "rev-parse", "HEAD")

    os.environ[COLLECT_MODE_ENV] = "replay"
    os.environ[REPLAY_DIR_ENV] = str(archive)
    os.environ[SNAPSHOT_DIR_ENV] = str(snapshots)
    answer = item(
        1,
        "VALUE_CHANGED",
        OTHER_DRUGS,
        "days_supply_limit",
        applies_to="other drugs and quasi drugs",
        old="2",
        new="1",
        unit="months",
    )
    model = FakeModel(workdir, [answer])
    worker.build_llm_client = lambda settings, state, http: (model.client, "")
    sandbox = Recorder()

    def make_backend(run_id, on_stage):
        store = SnapshotStore(worker.run_config().snapshot_dir)
        return BackendHarness(sandbox, store, root, on_stage=on_stage, log=lambda _: None)

    token = os.environ["AI_INTERNAL_TOKEN"]
    manager = RunManager(
        root=workdir / "runs",
        launch=lambda folder: ThreadRun(folder, make_backend),
        cleanup=lambda run_id: True,
        stop_worker=lambda folder: True,
        notifier=RunNotifier.from_env(os.environ.get("BE_INTERNAL_URL"), token),
    )
    app = create_app(manager, token)

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    url = f"http://127.0.0.1:{sock.getsockname()[1]}"
    print(json.dumps({"url": url, "base_commit": base_commit}), flush=True)
    uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[sock])


if __name__ == "__main__":
    main(Path(sys.argv[1]))
