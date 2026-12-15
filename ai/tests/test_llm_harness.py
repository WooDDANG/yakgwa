"""AI 하네스 공용 LLM 패키지(`ai/llm/`)의 경계 테스트(#307).

- 모든 LLM 호출은 `llm.client.build_llm_client()`가 조립한 클라이언트를 거친다. 공용 패키지 밖의
  코드가 LLM API 주소를 직접 부르면 키 풀·FIFO 스케줄러를 우회하므로 실패시킨다.
- 상태 폴더(`state_dir`)가 달라도 모든 프로세스가 같은 스케줄러 DB를 쓴다.
"""

from __future__ import annotations

import re
from pathlib import Path

import httpx
import pytest

from llm.client import LlmSettings, build_llm_client
from llm.nvidia_scheduler import SCHEDULER_DB_ENV, SHARED_SCHEDULER_DB, scheduler_db_path

AI = Path(__file__).resolve().parents[1]
SHARED_PACKAGE = AI / "llm"
SKIPPED_DIRS = {".venv", "node_modules", "tests", "__pycache__", ".pytest_cache", ".ruff_cache"}
CODE_SUFFIXES = {".py", ".mjs", ".js", ".mts", ".ts", ".sh"}

# LLM API를 직접 부르는 흔적: chat completions 경로와 알려진 LLM API 호스트
DIRECT_LLM_CALL = re.compile(
    r"chat/completions"
    r"|integrate\.api\.nvidia\.com"
    r"|openrouter\.ai/api"
    r"|api\.openai\.com"
    r"|api\.anthropic\.com"
    r"|generativelanguage\.googleapis\.com"
)

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["ok"],
    "properties": {"ok": {"type": "boolean"}},
}


def _code_files_outside_shared_package() -> list[Path]:
    files = []
    for path in AI.rglob("*"):
        rel = path.relative_to(AI)
        if not path.is_file() or path.suffix not in CODE_SUFFIXES:
            continue
        if SKIPPED_DIRS & set(rel.parts) or path.is_relative_to(SHARED_PACKAGE):
            continue
        files.append(path)
    return files


def test_no_code_outside_the_shared_package_calls_an_llm_api_directly():
    files = _code_files_outside_shared_package()
    assert any(p.name == "triage.py" for p in files)  # 검사 범위가 실제 코드를 덮는지 확인
    offenders = [
        f"{path.relative_to(AI)}:{number}: {line.strip()}"
        for path in files
        for number, line in enumerate(
            path.read_text(encoding="utf-8", errors="replace").splitlines(), 1
        )
        if DIRECT_LLM_CALL.search(line)
    ]
    assert not offenders, (
        "LLM API는 ai/llm/의 build_llm_client()로만 부른다(키 풀·스케줄러 우회 금지):\n"
        + "\n".join(offenders)
    )


def test_the_shared_package_itself_holds_the_llm_api_addresses():
    """위 검사 패턴이 실제 주소를 잡는지(패턴이 낡아 아무것도 못 잡는 일이 없게) 확인한다."""
    text = "\n".join(p.read_text(encoding="utf-8") for p in sorted(SHARED_PACKAGE.glob("*.py")))
    assert DIRECT_LLM_CALL.search(text)


def test_scheduler_db_is_one_shared_path_unless_overridden_by_env():
    assert SHARED_SCHEDULER_DB == AI.parent / "data" / "snapshots" / "_llm" / "scheduler.sqlite3"
    assert scheduler_db_path({}) == SHARED_SCHEDULER_DB
    assert scheduler_db_path({SCHEDULER_DB_ENV: "  "}) == SHARED_SCHEDULER_DB
    assert scheduler_db_path({SCHEDULER_DB_ENV: "/tmp/x/s.sqlite3"}) == Path("/tmp/x/s.sqlite3")


class FakeClock:
    def __init__(self) -> None:
        self.ms = 1_700_000_000_000

    def __call__(self) -> int:
        return self.ms

    def advance(self, ms: int) -> None:
        self.ms += ms


def _nvidia_ok(_request: httpx.Request) -> httpx.Response:
    body = {"choices": [{"message": {"content": '{"ok": true}'}}], "usage": {}}
    return httpx.Response(200, json=body)


def test_clients_with_different_state_dirs_share_one_rpm_budget(tmp_path, isolated_scheduler_db):
    """상태 폴더가 다른 두 클라이언트도 같은 DB로 NVIDIA 분당 한도를 나눈다."""
    clock = FakeClock()
    sleeps: list[float] = []

    def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock.advance(int(seconds * 1000))

    settings = LlmSettings.from_env(
        {"NVIDIA_API_KEY": "testkey-nvapi-1", "NVIDIA_REQUESTS_PER_MINUTE": "1"}, api="nvidia"
    )
    with httpx.Client(transport=httpx.MockTransport(_nvidia_ok)) as http:
        clients = [
            build_llm_client(settings, tmp_path / name, http, now_ms=clock, sleep=fake_sleep)[0]
            for name in ("checker-state", "patcher-state")
        ]
        for number, client in enumerate(clients):
            with client:
                client.complete_json([{"role": "user", "content": f"글 {number}"}], "check", SCHEMA)

    assert isolated_scheduler_db.exists()
    assert not any(
        (tmp_path / name / "scheduler.sqlite3").exists()
        for name in ("checker-state", "patcher-state")
    )
    # 분당 1회를 두 클라이언트가 나누므로 두 번째 요청은 60초를 기다린다
    assert sum(sleeps) == pytest.approx(60.0, abs=0.5)
