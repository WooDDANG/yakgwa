"""유지보수 실행 하나를 맡는 프로세스(실행 API가 띄운다).

    python -m patcher.worker <실행 폴더>

요청(request.json)을 읽어 하네스를 실행하고 단계 이벤트(events.jsonl), 결과 파일(변경 보고서와,
있으면 수정안), 결과(result.json)를 남긴다. 실행 오류와 예기치 않은 오류는 결과를 ERROR로 남긴다.
"""

from __future__ import annotations

import signal
import sys
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import NamedTuple

import httpx

from checker.fetch import USER_AGENT
from checker.llm import LlmSettings, build_llm_client
from patcher.delta import deltas_from_check_result, deltas_from_list, load_deltas
from patcher.harness import MAX_ATTEMPTS, Harness
from patcher.proposal import write_outputs
from patcher.runner import DockerRunner
from patcher.runs import EventLog, container_prefix, read_json, write_result
from patcher.target import DEMO_TARGET, LLM_STATE, REPO, Target
from patcher.truth import truth_for

SCENARIOS = Path(__file__).with_name("scenarios")
UNSUPPORTED = {"official_sources": "공식 출처 점검 입력은 3단계에서 지원한다"}

# (실행 ID, 실행 옵션, 단계 알림, 리소스) → 하네스. 조립 중에 연 것(LLM 클라이언트 등)은
# 리소스에 넣는다. 워커가 실행이 어떻게 끝나든(조립 실패 포함) 리소스를 닫는다.
HarnessFactory = Callable[[str, dict, Callable[[str, str], None], ExitStack], Harness]


class Stopped(BaseException):
    """실행 API가 실행을 멈췄다(SIGTERM).

    실행 오류(Exception)로 잡히지 않고 올라가며 with 블록과 finally가 쥔 키·슬롯 lease와
    리소스를 푼다. 결과는 실행 API가 적는다.
    """


def _on_sigterm(signum, frame) -> None:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)  # 정리하는 동안 다시 끊기지 않게
    raise Stopped


class InputError(ValueError):
    """요청의 입력을 실행할 수 없다(없는 시나리오, 형식이 틀린 변경 목록)."""


class RunInput(NamedTuple):
    goal: str
    deltas: list
    truth: dict | None  # 독립 정답(있는 시험 시나리오만)
    hypothetical: bool  # 만든 규칙(가상)으로 된 시험 시나리오: 수정안을 승인할 수 없다


def resolve_input(spec: dict) -> RunInput:
    """요청의 input → 실행할 목표, 변경 목록, 독립 정답, 가상 여부."""
    kind = spec["kind"]
    if kind in UNSUPPORTED:
        raise InputError(UNSUPPORTED[kind])
    if kind == "scenario":
        path = SCENARIOS / f"{spec['scenario_id']}.json"
        if not path.exists():
            raise InputError(f"시험 시나리오가 없다: {spec['scenario_id']}")
        meta, deltas = load_deltas(path)
        goal = f"{meta['id']}: {meta['title']}"
        return RunInput(goal, deltas, truth_for(meta["id"]), bool(meta.get("hypothetical")))
    if kind == "deltas":
        deltas = deltas_from_list(spec["deltas"], "request")
        return RunInput(f"변경 목록({len(deltas)}건)", deltas, None, False)
    if kind == "check_result":
        result = spec["check_result"]
        goal = f"점검 결과 {result.get('report_id', '')}".strip()
        try:
            deltas = deltas_from_check_result(result)
        except (KeyError, TypeError, AttributeError) as exc:  # 계약(check-result) 검사가 놓친 모양
            raise InputError(f"점검 결과의 형식이 틀렸다({type(exc).__name__}: {exc})") from exc
        return RunInput(goal, deltas, None, False)
    raise InputError(f"모르는 입력: {kind}")


def default_harness(
    run_id: str, options: dict, on_stage: Callable[[str, str], None], resources: ExitStack
) -> Harness:
    http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
    settings = LlmSettings.from_repo(REPO, enabled=options.get("use_llm", True))
    client, why = build_llm_client(settings, LLM_STATE, http)
    if client is None:
        print(f"LLM 없음: {why}. 정책 코드가 필요한 변경은 사람 확인 필요로 넘긴다", flush=True)
    else:
        resources.enter_context(client)
    runner = DockerRunner(name_prefix=container_prefix(run_id))
    max_attempts = options.get("max_attempts", MAX_ATTEMPTS)
    return Harness(
        Target(DEMO_TARGET), runner, client, max_attempts=max_attempts, on_stage=on_stage
    )


def clean(text: str) -> str:
    """오류 메시지에서 로컬 절대 경로(사용자 이름이 들어 있다)를 지운다."""
    return text.replace(str(REPO), "<저장소>").replace(str(Path.home()), "~")


def finish(folder: Path, status: str, **fields) -> None:
    """결과를 쓴다. 실행 API가 이미 닫은 실행(제한 시간, 재시작)이면 그 결과를 덮어쓰지 않는다."""
    if not (folder / "result.json").exists():
        write_result(folder, status, **fields)


def run(folder: Path, make_harness: HarnessFactory = default_harness) -> None:
    run_id = folder.name
    request = read_json(folder / "request.json")
    events = EventLog(folder / "events.jsonl")
    resources = ExitStack()
    try:
        spec = resolve_input(request["input"])
        harness = make_harness(run_id, request.get("options") or {}, events.emit, resources)
        state = harness.propose(
            spec.deltas,
            spec.goal,
            run_id=run_id,
            truth=spec.truth,
            base_release=request.get("base_release"),
            hypothetical=spec.hypothetical,
        )
        if state.run_error:
            finish(folder, "ERROR", error=clean(state.run_error))
            return
        write_outputs(state, harness.target, folder)
        finish(folder, "DONE", result=state.status, approvable=state.approvable)
    except Exception as exc:  # noqa: BLE001 - 실행은 어떤 오류든 ERROR로 끝낸다
        finish(folder, "ERROR", error=clean(f"예기치 않은 오류({type(exc).__name__}): {exc}"))
    finally:
        resources.close()


def serve(folder: Path, make_harness: HarnessFactory = default_harness) -> int:
    """실행 프로세스로서 실행한다. SIGTERM을 받으면 쥔 것을 풀고 128 + SIGTERM으로 끝난다."""
    signal.signal(signal.SIGTERM, _on_sigterm)
    try:
        run(folder, make_harness)
    except Stopped:
        print("실행 API가 실행을 멈춰 키·슬롯 lease와 리소스를 풀고 끝낸다", flush=True)
        return 128 + signal.SIGTERM
    return 0


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print("사용법: python -m patcher.worker <실행 폴더>", file=sys.stderr)
        return 2
    return serve(Path(args[0]))


if __name__ == "__main__":
    raise SystemExit(main())
