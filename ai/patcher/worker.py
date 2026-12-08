"""유지보수 실행 하나를 맡는 프로세스(실행 API가 띄운다).

    python -m patcher.worker <실행 폴더>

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
- 실행 API가 실행을 멈추면(SIGTERM) 그때의 단계로 중단 이벤트를 남긴다.
"""

from __future__ import annotations

import signal
import sys
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import NamedTuple

import httpx

from checker.config import Source
from checker.fetch import USER_AGENT, make_client
from checker.replay import replay_client
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from llm.client import LlmError, LlmSettings, build_llm_client
from llm.env import load_env
from patcher import official
from patcher.backend import BackendHarness, Collect, ResearchFactory, RunError
from patcher.delta import deltas_from_check_result, deltas_from_list, load_deltas
from patcher.harness import MAX_ATTEMPTS, Harness
from patcher.proposal import write_outputs
from patcher.runconfig import REPLAY, RunConfig
from patcher.runner import DockerRunner, RepoRunner
from patcher.runs import (
    EventLog,
    container_prefix,
    read_events,
    read_json,
    request_target,
    write_result,
)
from patcher.simulation import RepoSimulator
from patcher.target import DEMO_TARGET, LLM_STATE, REPO, Target
from patcher.truth import truth_for
from researcher.agent import ResearchBudget, Researcher
from researcher.tools import ResearchContext
from researcher.web import make_client as web_client

SCENARIOS = Path(__file__).with_name("scenarios")

# (실행 ID, 실행 옵션, 단계 알림, 리소스) → 하네스. 조립 중에 연 것(LLM 클라이언트 등)은
# 리소스에 넣는다. 워커가 실행이 어떻게 끝나든(조립 실패 포함) 리소스를 닫는다.
HarnessFactory = Callable[[str, dict, Callable[[str, str], None], ExitStack], Harness]
# (실행 ID, 단계 알림) → 실제 BE 대상 하네스
BackendFactory = Callable[[str, Callable[[str, str], None]], BackendHarness]
# (점검할 공식 출처, 실행 옵션, 단계 알림, 리소스) → 공식 출처 수집·점검 함수. 조립 중에 연 것
# (HTTP·LLM 클라이언트)은 리소스에 넣는다
CollectorFactory = Callable[[list[Source], dict, Callable[[str, str], None], ExitStack], Collect]
# (실행 옵션, 리소스) → 연구 에이전트 조립 함수. 요청이 연구를 켜지 않았으면 None
ResearchMaker = Callable[[dict, ExitStack], ResearchFactory | None]
PURPOSES = ("operation", "demo")
TARGETS = ("backend", "demo")
DEMO_KINDS = ("scenario", "deltas")  # 데모 대상에서만 실행하는 입력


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


class Plan(NamedTuple):
    """요청을 어떻게 실행할지: 요청 종류, 대상, 입력."""

    purpose: str
    target: str
    demo: RunInput | None  # 데모 대상의 입력
    goal: str = ""
    check_result: dict | None = None  # 실제 BE 대상의 점검 결과 입력
    deltas: list | None = None  # 실제 BE 대상의 Delta v2 입력
    sources: list[Source] | None = None  # 실제 BE 대상의 공식 출처 점검 입력


def plan_request(request: dict) -> Plan:
    """요청 → 실행 계획. 운영 요청이 데모 대상·시험 시나리오를 가리키면 InputError."""
    spec = request["input"]
    kind = spec["kind"]
    purpose, target = request_target(request)
    if purpose not in PURPOSES or target not in TARGETS:
        raise InputError(f"모르는 요청 종류·대상: {purpose}, {target}")
    if purpose == "operation" and target != "backend":
        raise InputError("운영 요청은 실제 BE 대상만 받는다(데모 대상은 시연 요청으로 실행한다)")
    if purpose == "operation" and kind == "scenario":
        raise InputError("운영 요청에 시험 시나리오를 넣을 수 없다(시연 요청으로 실행한다)")
    if target == "backend" and kind in DEMO_KINDS:
        raise InputError(
            f"{kind} 입력은 데모 대상에서만 실행한다. 실제 BE 대상은 점검 결과나 Delta v2를 받는다"
        )
    if target == "demo" and kind in ("deltas_v2", "official_sources"):
        what = "Delta v2" if kind == "deltas_v2" else "공식 출처 점검"
        raise InputError(f"{what} 입력은 실제 BE 대상에서만 실행한다")
    if (request.get("options") or {}).get("research") and target != "backend":
        raise InputError("연구 에이전트(options.research)는 실제 BE 대상에서만 쓴다")
    if (request.get("options") or {}).get("assessment_impact") and target != "backend":
        raise InputError("대표 입력 판정 비교(options.assessment_impact)는 실제 BE 대상에서만 쓴다")
    if request.get("base_commit") and target != "backend":
        raise InputError("기준 커밋(base_commit)은 실제 BE 대상에만 쓴다")
    if target == "demo":
        return Plan(purpose, target, resolve_input(spec))
    if kind == "check_result":
        result = spec["check_result"]
        goal = f"점검 결과 {result.get('report_id', '')}".strip()
        return Plan(purpose, target, None, goal, check_result=result)
    if kind == "deltas_v2":
        ids = [str(delta.get("id")) for delta in spec["deltas"]]
        duplicates = sorted({i for i in ids if ids.count(i) > 1})
        if duplicates:
            raise InputError(f"Delta v2 ID가 겹친다: {', '.join(duplicates)}")
        goal = f"Delta v2 {len(ids)}건"
        return Plan(purpose, target, None, goal, deltas=spec["deltas"])
    if kind == "official_sources":
        try:
            sources = official.select_sources(default_directory(), spec.get("source_ids"))
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        goal = f"공식 출처 점검({', '.join(s.id for s in sources)})"
        return Plan(purpose, target, None, goal, sources=sources)
    raise InputError(f"모르는 입력: {kind}")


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


def _run_demo(folder, plan, request, make_harness, events, resources):
    spec = plan.demo
    harness = make_harness(folder.name, request.get("options") or {}, events.emit, resources)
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
    except (InputError, RunError) as exc:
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
        print("사용법: python -m patcher.worker <실행 폴더>", file=sys.stderr)
        return 2
    return serve(Path(args[0]))


if __name__ == "__main__":
    raise SystemExit(main())
