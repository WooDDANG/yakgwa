"""도커 컨테이너를 띄우는 시험을 돌리라고 요청했는지 판단한다(conftest와 시험이 함께 쓴다)."""

# pytest가 `-m` 식을 해석하는 비공개 API라 pytest를 올릴 때 바뀔 수 있다. 그때는 이 모듈을
# 가장 먼저 쓰는 tests/test_docker_gate.py가 import나 호출 오류로 먼저 실패해 알려 준다.
from _pytest.mark.expression import Expression

REQUIRE_REPO_RUNNER_ENV = "YAKGWA_REQUIRE_REPO_RUNNER"
# 컨테이너를 띄우는 시험의 표시: repo_runner(실제 저장소 검증 이미지), docker(검증 이미지)
DOCKER_MARKERS = ("repo_runner", "docker")


def docker_tests_selected(marker: str, markexpr: str | None, environ) -> bool:
    """`-m` 식이 이 표시의 시험을 고르면 True. repo_runner는 필수 모드도 True다.

    필수 모드는 `YAKGWA_REQUIRE_REPO_RUNNER=1`이다.

    pytest가 `-m` 식을 해석하는 방법 그대로, "이 표시 하나만 가진 시험"이 식에 뽑히는지 묻는다.
    `not repo_runner`나 `slow`처럼 고르지 않는 식은 False다.
    """
    if marker == "repo_runner" and environ.get(REQUIRE_REPO_RUNNER_ENV) == "1":
        return True
    if not (markexpr or "").strip():
        return False
    return Expression.compile(markexpr).evaluate(lambda name, **_: name == marker)
