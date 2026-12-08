import json
import os
from pathlib import Path

import pytest
from docker_gate import DOCKER_MARKERS, REQUIRE_REPO_RUNNER_ENV, docker_tests_selected

from checker.config import load_sources
from checker.rules import load_rules
from checker.tables import controlled_substances_from_cells, parse_table
from core.runner import DockerRunner, RepoRunner
from llm.client import LlmClient
from llm.nvidia_scheduler import SCHEDULER_DB_ENV

# 이 환경 변수가 "1"이면 실제 저장소 검증 이미지가 필요한 시험(repo_runner 표시)을 건너뛰지 않는다.
# 이미지가 없거나 오래됐거나 시험이 스스로 건너뛰면 실패한다(CI의 runner 이미지 job, #348).
# 도커 컨테이너를 띄우는 시험(repo_runner·docker 표시)은 요청할 때만 돈다: `-m repo_runner`,
# `-m docker`, 또는 repo_runner는 이 변수.


def _require_repo_runner() -> bool:
    return os.environ.get(REQUIRE_REPO_RUNNER_ENV) == "1"


def pytest_collection_modifyitems(config, items):
    """도커 시험(repo_runner·docker 표시)은 요청할 때만 돌고, 이미지가 없거나 오래됐으면 건너뛴다.

    요청하지 않으면(기본) 도커에 묻지도 않고 건너뛴다. 요청했는데 이미지가 없거나 repo_runner는
    지금 lockfile·runner 정의와 다르면, 다시 빌드할 명령이 든 까닭으로 건너뛰고 `-rs`로
    보인다(#348).
    필수 모드에서는 아래 pytest_runtest_makereport가 repo_runner의 건너뜀을 실패로 바꾼다.
    """
    markexpr = config.getoption("markexpr")
    for marker in DOCKER_MARKERS:
        marked = [item for item in items if item.get_closest_marker(marker)]
        if not marked:
            continue
        if not docker_tests_selected(marker, markexpr, os.environ):
            skip = pytest.mark.skip(
                reason=(
                    "도커 컨테이너를 띄우는 시험이라 요청할 때만 돈다: "
                    f"`uv run pytest -m {marker}`"
                    + (f" 또는 {REQUIRE_REPO_RUNNER_ENV}=1" if marker == "repo_runner" else "")
                )
            )
        else:
            runner = RepoRunner() if marker == "repo_runner" else DockerRunner()
            problem = runner.problem()
            if problem is None:
                continue
            what = "실제 저장소 검증 이미지" if marker == "repo_runner" else "검증 이미지"
            skip = pytest.mark.skip(reason=f"{what}를 쓸 수 없다: {problem}")
        for item in marked:
            item.add_marker(skip)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    """필수 모드에서 repo_runner 시험을 건너뛰면(이미지 문제든 시험 안의 skip이든) 실패다."""
    outcome = yield
    report = outcome.get_result()
    if report.skipped and _require_repo_runner() and item.get_closest_marker("repo_runner"):
        report.outcome = "failed"
        report.longrepr = f"{REQUIRE_REPO_RUNNER_ENV}=1인데 건너뛰었다: {report.longrepr}"


FIXTURES = Path(__file__).parent / "fixtures"
PAGES = FIXTURES / "pages"
SAMPLE_RULES = Path(__file__).parents[1] / "examples" / "rules-jp-sample.json"

# 테스트에서 쓰는 API 키는 모두 이 접두사로 시작한다(예: "testkey-nvapi-1").
# 아래 key_leak_guard가 테스트마다 이 문자열이 남지 않았는지 확인한다.
TEST_KEY_PREFIX = "testkey-"
# 키가 원래 있어야 하는 파일(환경 파일)만 확인에서 뺀다
KEY_HOME_FILES = {".env"}


def _leaks_in_folder(folder: Path) -> list[str]:
    needle = TEST_KEY_PREFIX.encode()
    return [
        str(path.relative_to(folder))
        for path in sorted(folder.rglob("*"))
        if path.is_file() and path.name not in KEY_HOME_FILES and needle in path.read_bytes()
    ]


def _leaks_in_client(client: LlmClient) -> list[str]:
    records = {
        "실패·사용량 기록(usage)": json.dumps(client.usage.as_dict(), ensure_ascii=False),
        "막힌 API 사유(blocked)": json.dumps(client.blocked, ensure_ascii=False),
    }
    return [name for name, text in records.items() if TEST_KEY_PREFIX in text]


@pytest.fixture(autouse=True)
def isolated_scheduler_db(tmp_path, monkeypatch):
    """테스트마다 공용 스케줄러 DB(`data/snapshots/_llm/`) 대신 임시 DB를 쓴다(#307).

    임시 폴더 안에 두어 아래 key_leak_guard가 이 DB에서도 키 원문을 찾는다.
    """
    db = tmp_path / "_scheduler" / "scheduler.sqlite3"
    monkeypatch.setenv(SCHEDULER_DB_ENV, str(db))
    return db


@pytest.fixture(autouse=True)
def key_leak_guard(request, monkeypatch):
    """모든 테스트가 끝난 뒤 키 원문이 임시 폴더(캐시, SQLite, 사용량 파일)와
    LlmClient의 실패 기록(오류 문장)·사용량 기록에 남지 않았는지 확인한다(#165).

    테스트를 새로 쓰는 사람이 따로 단언하지 않아도 키 누출 회귀가 잡힌다.
    """
    clients: list[LlmClient] = []  # 테스트가 끝난 뒤에도 기록을 보려고 붙잡아 둔다
    original_init = LlmClient.__init__

    def tracking_init(self, *args, **kwargs):
        original_init(self, *args, **kwargs)
        clients.append(self)

    monkeypatch.setattr(LlmClient, "__init__", tracking_init)
    # 임시 폴더는 이 확인이 끝난 뒤에 치워지도록 미리 받아 둔다
    folder = request.getfixturevalue("tmp_path") if "tmp_path" in request.fixturenames else None
    yield
    leaks = [f"LlmClient {where}" for client in clients for where in _leaks_in_client(client)]
    if folder is not None:
        leaks += [f"임시 폴더 {name}" for name in _leaks_in_folder(folder)]
    if leaks:
        pytest.fail(f"API 키 원문({TEST_KEY_PREFIX}…)이 남았다: {', '.join(leaks)}")


@pytest.fixture(scope="session")
def sources():
    return {s.id: s for s in load_sources()}


@pytest.fixture(scope="session")
def page():
    """보관본(Wayback Machine 원문) 읽기: page("ncd_en_2024-07-12")."""

    def _read(name: str) -> bytes:
        return (PAGES / f"{name}.html").read_bytes()

    return _read


@pytest.fixture(scope="session")
def pdf():
    """시험용 PDF 원문: pdf("ncd_list_2024-12-12")."""

    def _read(name: str) -> bytes:
        return (FIXTURES / "pdfs" / f"{name}.pdf").read_bytes()

    return _read


@pytest.fixture(scope="session")
def table_fixture():
    """보관본 PDF에서 읽어 둔 표 칸: table_fixture("2023-08") → {"cells", "frame", ...}."""

    def _read(label: str) -> dict:
        path = FIXTURES / "tables" / f"ncd_list_{label}.json"
        return json.loads(path.read_text(encoding="utf-8"))

    return _read


@pytest.fixture(scope="session")
def edition(table_fixture, pdf):
    """판별 통제물질 목록 TableParse. "2024-12"는 실제 PDF를 읽는다."""
    cache = {}

    def _parse(label: str):
        if label not in cache:
            if label == "2024-12":
                raw = pdf("ncd_list_2024-12-12")
                cache[label] = parse_table("ncd_controlled_substances", raw)
            else:
                data = table_fixture(label)
                cache[label] = controlled_substances_from_cells(data["cells"], data["frame"])
        return cache[label]

    return _parse


@pytest.fixture(scope="session")
def sample_rules():
    return load_rules(SAMPLE_RULES)
