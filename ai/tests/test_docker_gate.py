"""도커 컨테이너를 띄우는 시험(`repo_runner`, `docker` 표시)은 요청할 때만 돈다.

기본 `pytest`는 이 시험을 건너뛰고 도커에 묻지도 않는다. 이미지가 최신인지에 따라 로컬 결과가
달라지고 컨테이너가 수십 개 뜨는 일을 막는다. 돌리려면 `-m repo_runner`(실제 저장소 검증 이미지)나
`-m docker`(검증 이미지)를 쓴다. `YAKGWA_REQUIRE_REPO_RUNNER=1`은 repo_runner 시험을 필수로 만든다.

CI의 `AI repo runner` job은 `-m repo_runner`와 이 변수를 쓴다. `docker` 시험은 CI가 `yakgwa-runner`
이미지를 만들지 않아 원래 CI에서 건너뛰어지고, 로컬에서 `-m docker`로 돌린다.
"""

import pytest
from docker_gate import docker_tests_selected

REQUIRE = {"YAKGWA_REQUIRE_REPO_RUNNER": "1"}


@pytest.mark.parametrize(
    ("marker", "markexpr", "environ", "expected"),
    [
        ("repo_runner", "", {}, False),  # 기본: 돌리지 않는다
        ("repo_runner", None, {}, False),
        ("repo_runner", "repo_runner", {}, True),  # -m repo_runner
        ("repo_runner", "repo_runner and not slow", {}, True),
        ("repo_runner", "slow or repo_runner", {}, True),
        ("repo_runner", "not repo_runner", {}, False),  # 일부러 뺀다
        ("repo_runner", "not  repo_runner and slow", {}, False),
        ("repo_runner", "not (repo_runner)", {}, False),  # 괄호로 감싼 부정도 정확히 읽는다
        ("repo_runner", "(repo_runner)", {}, True),
        ("repo_runner", "slow", {}, False),  # 다른 표시만 고른다
        ("repo_runner", "", REQUIRE, True),  # 필수 모드
        ("repo_runner", "not repo_runner", REQUIRE, True),
        ("repo_runner", "", {"YAKGWA_REQUIRE_REPO_RUNNER": "0"}, False),
        ("repo_runner", "my_repo_runner_x", {}, False),  # 이름이 비슷한 다른 표시
        ("docker", "", {}, False),
        ("docker", "docker", {}, True),  # -m docker
        ("docker", "repo_runner", {}, False),  # 다른 도커 표시는 서로 고르지 않는다
        ("docker", "", REQUIRE, False),  # 필수 모드는 repo_runner에만 쓴다
        ("docker", "not docker", {}, False),
    ],
)
def test_docker_tests_run_only_when_asked(marker, markexpr, environ, expected):
    assert docker_tests_selected(marker, markexpr, environ) is expected
