"""유지보수 실행 하나를 맡는 프로세스(실행 API가 띄운다).

    python -m api.worker <실행 폴더>

요청(request.json)을 읽어 하네스를 실행하고 단계 이벤트(events.jsonl), 결과 파일(변경 보고서와,
있으면 수정안), 결과(result.json)를 남긴다. 실행 오류와 예기치 않은 오류는 결과를 ERROR로 남긴다.

요청은 운영 요청(`purpose: operation`)과 시연 요청(`purpose: demo`, 기본)으로 나뉜다(#290).
두 요청 모두 실제 BE 대상으로 실행한다. 시연 요청의 수정안은 승인 가능이 되지 않는다.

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

import signal
import sys
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import NamedTuple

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
from checker.replay import OverlayTransport, pages_client, replay_client
from checker.replay_cases import ReplayCase
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from core.admission_v3 import fetch_current_policy
from core.runner import RepoRunner
from core.target import LLM_STATE, REPO
from llm.client import LlmClient, LlmError, LlmSettings, build_llm_client
from llm.env import env_value, load_env
from patcher import official
from patcher.backend import BackendHarness, Collect, ResearchFactory, RunError
from patcher.proposal import write_outputs
from patcher.runconfig import REPLAY, RunConfig
from patcher.simulation import RepoSimulator
from patcher.truth import load_backend_truth
from researcher.agent import ResearchBudget, Researcher
from researcher.tools import ResearchContext
from researcher.web import make_client as web_client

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


def _llm_client(options: dict, resources: ExitStack) -> tuple[LlmClient | None, str]:
    http = resources.enter_context(httpx.Client(headers={"User-Agent": USER_AGENT}))
    settings = LlmSettings.from_repo(REPO, enabled=options.get("use_llm", True))
    client, why = build_llm_client(settings, LLM_STATE, http)
    if client is not None:
        resources.enter_context(client)
    return client, why


def _snapshot_store(
    snapshot_dir: Path | None = None, config: RunConfig | None = None
) -> SnapshotStore:
    return SnapshotStore(snapshot_dir or (config or run_config()).snapshot_dir)


def default_backend(
    run_id: str, on_stage: Callable[[str, str], None], snapshot_dir: Path | None = None
) -> BackendHarness:
    """snapshot_dir: 보관본 재생 사례 실행의 스냅샷 폴더(없으면 서버 설정의 폴더)."""
    runner = RepoRunner(name_prefix=container_prefix(run_id))
    url, token = env_value(REPO, "BE_INTERNAL_URL"), env_value(REPO, "AI_INTERNAL_TOKEN")
    return BackendHarness(
        runner,
        _snapshot_store(snapshot_dir),
        REPO,
        on_stage=on_stage,
        simulator_for=lambda base: RepoSimulator(runner, base),
        answer_key=load_backend_truth,  # 사람이 쓴 독립 정답(#296). 파일이 없으면 평가하지 않는다
        current_policy=(lambda: fetch_current_policy(url, token)) if url and token else None,
    )


class ReplayRun(NamedTuple):
    """보관본 재생 사례 실행: 고른 사례와 이 실행만 쓰는 스냅샷 폴더."""

    case: ReplayCase
    snapshot_dir: Path


def replay_snapshot_dir(folder: Path) -> Path:
    """보관본 재생 사례 실행의 스냅샷 폴더(실행 폴더 안이라 실행마다 새 기준에서 시작한다)."""
    return folder / "snapshots"


def default_collector(
    sources: list[Source],
    options: dict,
    emit: Callable[[str, str], None],
    resources: ExitStack,
    replay: ReplayRun | None = None,
) -> Collect:
    if replay is not None:
        return _replay_collector(sources, options, emit, resources, replay)
    config = run_config()
    if config.collect_mode == REPLAY:
        fetch_client = resources.enter_context(replay_client(config.replay_dir, sources))
    else:
        fetch_client = resources.enter_context(make_client())
    client, why = _llm_client(options, resources)
    store = _snapshot_store(config=config)

    def collect(policy_root: Path) -> tuple[dict, list[dict], list[dict]]:
        collected = official.collect(
            sources,
            fetch_client=fetch_client,
            store=store,
            policy_root=policy_root,
            llm_client=client,
            llm_reason=why or "LLM 키가 없어 LLM 단계를 건너뜀",
            emit=emit,
        )
        return collected.report, collected.snapshots, collected.source_checks

    return collect


def _replay_collector(
    sources: list[Source],
    options: dict,
    emit: Callable[[str, str], None],
    resources: ExitStack,
    replay: ReplayRun,
) -> Collect:
    """보관본 재생 사례의 기준 판을 기준 스냅샷으로 심은 뒤 새 판을 수집·점검한다."""
    case = replay.case
    before = resources.enter_context(pages_client({case.source: case.before}, sources))
    after = resources.enter_context(pages_client({case.source: case.after}, sources))
    client, why = _llm_client(options, resources)
    store = _snapshot_store(replay.snapshot_dir)

    def collect(policy_root: Path) -> tuple[dict, list[dict], list[dict]]:
        emit("CHECKING_SOURCES", f"보관본 재생 사례 {case.id}: 기준 판을 기준 스냅샷으로 심는다")
        official.collect(
            sources,
            fetch_client=before,
            store=store,
            policy_root=policy_root,
            llm_client=None,  # 기준 스냅샷이 없으면 저장만 하고 모델을 부르지 않는다
            llm_reason="기준 판 심기",
            emit=lambda stage, message: None,
            delay=0,
        )
        emit("CHECKING_SOURCES", f"보관본 재생 사례 {case.id}: 새 판을 수집해 기준 판과 비교한다")
        collected = official.collect(
            sources,
            fetch_client=after,
            store=store,
            policy_root=policy_root,
            llm_client=client,
            llm_reason=why or "LLM 키가 없어 LLM 단계를 건너뜀",
            emit=emit,
            delay=0,
        )
        return collected.report, collected.snapshots, collected.source_checks

    return collect


class _NoModel:
    """LLM을 쓸 수 없을 때의 연구 모델. 부르면 항목마다 사람 확인 필요로 끝난다."""

    def __init__(self, why: str) -> None:
        self.why = why

    def complete_json(self, messages, name, schema, max_tokens=0):
        raise LlmError(self.why)


def default_research(
    options: dict, resources: ExitStack, replay: ReplayRun | None = None
) -> ResearchFactory | None:
    """요청이 연구를 켰을 때(`options.research`)만 연구 에이전트를 만든다(#294).

    예산은 환경 변수(`RESEARCH_MAX_*`, 저장소 루트 `.env`)로 조정한다.
    보관본 재생 사례 실행(replay)이면 그 실행의 스냅샷 폴더를 읽고, 웹 조회가 재생한 출처의 주소를
    물으면 실제 사이트 대신 재생한 새 판을 답한다(점검과 연구가 같은 원문을 본다).
    """
    if not options.get("research"):
        return None
    budget = ResearchBudget.from_env(load_env(REPO))
    transport = None
    if replay is not None:
        entry = default_directory().resolve(replay.case.source)
        pages = {entry.record.url: replay.case.after} if entry is not None else {}
        transport = OverlayTransport(pages, httpx.HTTPTransport())
    web = resources.enter_context(web_client(transport))  # 리다이렉트를 스스로 따라가지 않는다
    client, why = _llm_client(options, resources)
    model = client if client is not None else _NoModel(why or "LLM을 쓸 수 없다")
    store = _snapshot_store(replay.snapshot_dir if replay else None)

    def factory(commit: str) -> Researcher:
        ctx = ResearchContext(commit, store=store, http_client=web)
        return Researcher(ctx, model, budget)

    return factory


def clean(text: str) -> str:
    """오류 메시지에서 로컬 절대 경로(사용자 이름이 들어 있다)를 지운다."""
    return text.replace(str(REPO), "<저장소>").replace(str(Path.home()), "~")


def finish(folder: Path, status: str, **fields) -> None:
    """결과를 쓴다. 실행 API가 이미 닫은 실행(제한 시간, 재시작)이면 그 결과를 덮어쓰지 않는다."""
    if not (folder / "result.json").exists():
        write_result(folder, status, **fields)


def _run_backend(
    folder, plan, request, make_backend, make_collector, make_research, events, resources
):
    options = request.get("options") or {}
    replay = None
    if plan.replay is not None:
        replay = ReplayRun(plan.replay, replay_snapshot_dir(folder))
        # 사례 실행만 추가 인자를 넘긴다(인자를 받지 않는 기존 조립 함수는 그대로 쓴다)
        harness = make_backend(folder.name, events.emit, snapshot_dir=replay.snapshot_dir)
    else:
        harness = make_backend(folder.name, events.emit)
    collect = None
    if plan.sources is not None and replay is not None:
        collect = make_collector(plan.sources, options, events.emit, resources, replay=replay)
    elif plan.sources is not None:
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
        return state, patch
    if replay is not None:
        research = make_research(options, resources, replay=replay)
    else:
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
    return state, patch


def run(
    folder: Path,
    make_backend: BackendFactory = default_backend,
    make_collector: CollectorFactory = default_collector,
    make_research: ResearchMaker = default_research,
) -> None:
    request = read_json(folder / "request.json")
    events = EventLog(folder / "events.jsonl")
    resources = ExitStack()
    try:
        plan = plan_request(request, allow_replay=run_config().allow_replay)
        state, patch = _run_backend(
            folder, plan, request, make_backend, make_collector, make_research, events, resources
        )
        if state.run_error:
            finish(folder, "ERROR", error=clean(state.run_error))
            return
        write_outputs(state, folder, patch=patch)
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


def serve(
    folder: Path,
    *,
    make_backend: BackendFactory = default_backend,
    make_collector: CollectorFactory = default_collector,
) -> int:
    """실행 프로세스로서 실행한다. SIGTERM을 받으면 쥔 것을 풀고 128 + SIGTERM으로 끝난다."""
    signal.signal(signal.SIGTERM, _on_sigterm)
    try:
        run(folder, make_backend=make_backend, make_collector=make_collector)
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
