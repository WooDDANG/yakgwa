"""유지보수 실행 하나를 맡는 프로세스(실행 API가 띄운다).

    python -m api.worker <실행 폴더>

요청(request.json)을 읽어 하네스를 실행하고 단계 이벤트(events.jsonl), 결과 파일(변경 보고서와,
있으면 수정안), 결과(result.json)를 남긴다. 실행 오류와 예기치 않은 오류는 결과를 ERROR로 남긴다.

요청은 운영 요청(`purpose: operation`)과 시연 요청(`purpose: demo`, 기본)으로 나뉜다(#290).
대상은 실제 BE(`target: backend`, 저장소의 정책 원본과 BE)와 데모 판단 엔진(`target: demo`)이다.

- 운영 요청은 실제 BE 대상의 공식 출처 점검·점검 결과·Delta v2 입력만 받는다. 데모 대상이나
  시험 시나리오를 가리키면 실패한다.
- 대상이 없으면 공식 출처 점검·점검 결과·Delta v2 입력은 실제 BE, 시험 시나리오·`RegulationDelta`
  목록은 데모 대상이다. 시험 시나리오와 `RegulationDelta` 목록은 데모 대상에서만 실행한다
  (기존 시연·평가 재현).
- 데모 대상의 수정안과 시연 요청의 수정안은 승인 가능이 되지 않는다.
- 공식 출처 점검 입력(#291)은 공식 출처 수집·점검(`patcher.official`)으로 점검 결과를 만든 뒤
  점검 결과 입력과 같은 실제 BE 대상 경로를 탄다. 실제 BE 대상에서만 실행한다.
- 실제 BE 대상 요청이 `options.research: true`면 연구 에이전트(#294)가 자동으로 옮기지 못한 항목을
  연구한다(기본은 끄기). 연구 에이전트의 `simulate_assessment`는 실제 BE 판단 엔진의 격리 판정
  실행기(#323)를 쓴다.
- 실제 BE 대상 요청이 `options.assessment_impact: true`면 검증 통과한 수정안의 대표 입력 판정을
  기준 정책과 비교한다(#323, 기본은 끄기).
- 재검증 입력(#190, `revalidation`)은 기준 커밋이 바뀐 수정안의 diff를 모델 없이 새 기준 커밋에
  적용해 다시 검증한다. 새 기준 커밋(`base_commit`)이 필요하고 실제 BE 대상에서만 실행하며,
  diff가 적용되지 않으면 충돌한 파일을 까닭으로 적은 사람 확인 필요로 끝난다.
- 실행 API가 실행을 멈추면(SIGTERM) 그때의 단계로 중단 이벤트를 남긴다.
"""

from __future__ import annotations

import shutil
import signal
import sys
import tempfile
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import TYPE_CHECKING

import httpx

from api.planning import InputError, plan_request
from api.runs import (
    EventLog,
    container_prefix,
    read_events,
    read_json,
    write_result,
)
from checker.config import Source
from checker.fetch import USER_AGENT, make_client
from checker.replay import replay_client
from checker.store import SnapshotStore
from core.runner import DockerRunner, RepoRunner
from core.target import DEMO_TARGET, LLM_STATE, REPO, Target, TargetError, prepare_target
from llm.client import LlmError, LlmSettings, build_llm_client
from llm.env import load_env
from patcher import official
from patcher.backend import BackendHarness, Collect, ResearchFactory, RunError
from patcher.proposal import write_outputs
from patcher.runconfig import REPLAY, RunConfig
from patcher.simulation import RepoSimulator
from researcher.agent import ResearchBudget, Researcher
from researcher.tools import ResearchContext

if TYPE_CHECKING:
    from patcher.harness import Harness
from researcher.web import make_client as web_client

# (실행 ID, 실행 옵션, 단계 알림, 리소스) → 하네스. 조립 중에 연 것(LLM 클라이언트 등)은
# 리소스에 넣는다. 워커가 실행이 어떻게 끝나든(조립 실패 포함) 리소스를 닫는다.
HarnessFactory = Callable[[str, dict, Callable[[str, str], None], ExitStack], "Harness"]
# (실행 ID, 단계 알림) → 실제 BE 대상 하네스
BackendFactory = Callable[[str, Callable[[str, str], None]], BackendHarness]
# (점검할 공식 출처, 실행 옵션, 단계 알림, 리소스) → 공식 출처 수집·점검 함수. 조립 중에 연 것
# (HTTP·LLM 클라이언트)은 리소스에 넣는다
CollectorFactory = Callable[[list[Source], dict, Callable[[str, str], None], ExitStack], Collect]
# (실행 옵션, 리소스) → 연구 에이전트 조립 함수. 요청이 연구를 켜지 않았으면 None
ResearchMaker = Callable[[dict, ExitStack], ResearchFactory | None]


class Stopped(BaseException):
    """실행 API가 실행을 멈췄다(SIGTERM).

    실행 오류(Exception)로 잡히지 않고 올라가며 with 블록과 finally가 쥔 키·슬롯 lease와
    리소스를 푼다. 결과는 실행 API가 적는다.
    """


def _on_sigterm(signum, frame) -> None:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)  # 정리하는 동안 다시 끊기지 않게
    raise Stopped


def run_config() -> RunConfig:
    """서버 환경의 스냅샷 폴더·수집 방식 설정(#370). 요청 본문으로는 바꿀 수 없다."""
    return RunConfig.from_env(load_env(REPO), REPO)


def default_backend(run_id: str, on_stage: Callable[[str, str], None]) -> BackendHarness:
    runner = RepoRunner(name_prefix=container_prefix(run_id))
    return BackendHarness(
        runner,
        SnapshotStore(run_config().snapshot_dir),
        REPO,
        on_stage=on_stage,
        simulator_for=lambda base: RepoSimulator(runner, base),
    )


def default_collector(
    sources: list[Source], options: dict, emit: Callable[[str, str], None], resources: ExitStack
) -> Collect:
    config = run_config()
    if config.collect_mode == REPLAY:
        fetch_client = resources.enter_context(replay_client(config.replay_dir, sources))
    else:
        fetch_client = resources.enter_context(make_client())
    http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
    settings = LlmSettings.from_repo(REPO, enabled=options.get("use_llm", True))
    client, why = build_llm_client(settings, LLM_STATE, http)
    if client is not None:
        resources.enter_context(client)
    store = SnapshotStore(config.snapshot_dir)

    def collect(policy_root: Path) -> tuple[dict, list[dict]]:
        collected = official.collect(
            sources,
            fetch_client=fetch_client,
            store=store,
            policy_root=policy_root,
            llm_client=client,
            llm_reason=why or "LLM 키가 없어 LLM 단계를 건너뜀",
            emit=emit,
        )
        return collected.report, collected.snapshots

    return collect


class _NoModel:
    """LLM을 쓸 수 없을 때의 연구 모델. 부르면 항목마다 사람 확인 필요로 끝난다."""

    def __init__(self, why: str) -> None:
        self.why = why

    def complete_json(self, messages, name, schema, max_tokens=0):
        raise LlmError(self.why)


def default_research(options: dict, resources: ExitStack) -> ResearchFactory | None:
    """요청이 연구를 켰을 때(`options.research`)만 연구 에이전트를 만든다(#294).

    예산은 환경 변수(`RESEARCH_MAX_*`, 저장소 루트 `.env`)로 조정한다.
    """
    if not options.get("research"):
        return None
    budget = ResearchBudget.from_env(load_env(REPO))
    http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
    web = resources.enter_context(web_client())  # 리다이렉트를 스스로 따라가지 않는다
    settings = LlmSettings.from_repo(REPO, enabled=options.get("use_llm", True))
    client, why = build_llm_client(settings, LLM_STATE, http)
    if client is not None:
        resources.enter_context(client)
    model = client if client is not None else _NoModel(why or "LLM을 쓸 수 없다")
    store = SnapshotStore(run_config().snapshot_dir)

    def factory(commit: str) -> Researcher:
        ctx = ResearchContext(commit, store=store, http_client=web)
        return Researcher(ctx, model, budget)

    return factory


def default_harness(
    run_id: str, options: dict, on_stage: Callable[[str, str], None], resources: ExitStack
) -> Harness:
    from patcher.harness import Harness

    http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
    settings = LlmSettings.from_repo(REPO, enabled=options.get("use_llm", True))
    client, why = build_llm_client(settings, LLM_STATE, http)
    if client is None:
        print(f"LLM 없음: {why}. 정책 코드가 필요한 변경은 사람 확인 필요로 넘긴다", flush=True)
    else:
        resources.enter_context(client)
    runner = DockerRunner(name_prefix=container_prefix(run_id))
    max_attempts = options.get("max_attempts", settings.max_retry_count)
    return Harness(
        Target(DEMO_TARGET),
        runner,
        client,
        max_attempts=max_attempts,
        on_stage=on_stage,
        allow_code_generation=False,
    )


def clean(text: str) -> str:
    """오류 메시지에서 로컬 절대 경로(사용자 이름이 들어 있다)를 지운다."""
    return text.replace(str(REPO), "<저장소>").replace(str(Path.home()), "~")


def finish(folder: Path, status: str, **fields) -> None:
    """결과를 쓴다. 실행 API가 이미 닫은 실행(제한 시간, 재시작)이면 그 결과를 덮어쓰지 않는다."""
    if not (folder / "result.json").exists():
        write_result(folder, status, **fields)


def _run_demo(folder, plan, request, make_harness, events, resources):
    spec = plan.demo
    harness = make_harness(folder.name, request.get("options") or {}, events.emit, resources)
    base_commit = request.get("base_commit")
    if base_commit:  # 기준 검증과 수정은 기준 커밋에서 꺼낸 사본에서 한다. 끝나면 지운다
        scratch = Path(tempfile.mkdtemp(prefix="yakgwa-target-"))
        resources.callback(shutil.rmtree, scratch, ignore_errors=True)
        harness.target = prepare_target(REPO, base_commit, scratch / "target")
    state = harness.propose(
        spec.deltas,
        spec.goal,
        run_id=folder.name,
        truth=spec.truth,
        base_release=request.get("base_release"),
        hypothetical=spec.hypothetical,
    )
    state.target_kind, state.purpose = "demo", plan.purpose
    if state.approvable:
        state.approvable = False
        state.notes.append("데모 대상(시연용 판단 엔진)의 수정안이라 승인할 수 없다")
    return state, harness.target, None


def _run_backend(
    folder, plan, request, make_backend, make_collector, make_research, events, resources
):
    harness = make_backend(folder.name, events.emit)
    options = request.get("options") or {}
    collect = None
    if plan.sources is not None:
        collect = make_collector(plan.sources, options, events.emit, resources)
    if plan.patch is not None:  # 재검증: 모델도 연구 에이전트도 쓰지 않는다(#190)
        state, patch = harness.revalidate(
            plan.goal,
            run_id=folder.name,
            purpose=plan.purpose,
            patch=plan.patch,
            base_commit=request["base_commit"],
            base_release=request.get("base_release"),
            assessment_impact=bool(options.get("assessment_impact")),
        )
        return state, None, patch
    research = make_research(options, resources)
    state, patch = harness.propose(
        plan.goal,
        run_id=folder.name,
        purpose=plan.purpose,
        check_result=plan.check_result,
        deltas=plan.deltas,
        collect=collect,
        base_commit=request.get("base_commit"),
        base_release=request.get("base_release"),
        research=research,
        assessment_impact=bool(options.get("assessment_impact")),
    )
    return state, None, patch


def run(
    folder: Path,
    make_harness: HarnessFactory = default_harness,
    make_backend: BackendFactory = default_backend,
    make_collector: CollectorFactory = default_collector,
    make_research: ResearchMaker = default_research,
) -> None:
    request = read_json(folder / "request.json")
    events = EventLog(folder / "events.jsonl")
    resources = ExitStack()
    try:
        plan = plan_request(request)
        if plan.target == "demo":
            state, target, patch = _run_demo(folder, plan, request, make_harness, events, resources)
        else:
            state, target, patch = _run_backend(
                folder,
                plan,
                request,
                make_backend,
                make_collector,
                make_research,
                events,
                resources,
            )
        if state.run_error:
            finish(folder, "ERROR", error=clean(state.run_error))
            return
        write_outputs(state, target, folder, patch=patch)
        finish(
            folder,
            "DONE",
            result=state.status,
            approvable=state.approvable,
            record={
                "base_commit": state.base_commit,
                "base_fingerprint": state.base_fingerprint,
                "delta_results": [summary(item) for item in state.delta_results],
            },
        )
    except (InputError, RunError, TargetError) as exc:
        finish(folder, "ERROR", error=clean(str(exc)))
    except Exception as exc:  # noqa: BLE001 - 실행은 어떤 오류든 ERROR로 끝낸다
        finish(folder, "ERROR", error=clean(f"예기치 않은 오류({type(exc).__name__}): {exc}"))
    except Stopped:
        past = read_events(folder / "events.jsonl")
        stage = past[-1]["stage"] if past else "ROUTING"
        events.emit(stage, "실행 API가 실행을 멈췄다(중단). 키·슬롯 lease와 리소스를 푼다")
        raise
    finally:
        resources.close()


def summary(item: dict) -> dict:
    """실행 상태(MaintenanceRun)에 싣는 항목 요약(diff와 검증 전체는 수정안·변경 보고서에 있다)."""
    keys = ("id", "target_rule_id", "status", "route", "reasons", "effective_date")
    return {key: item[key] for key in keys if key in item}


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
        print("사용법: python -m api.worker <실행 폴더>", file=sys.stderr)
        return 2
    return serve(Path(args[0]))


if __name__ == "__main__":
    raise SystemExit(main())
