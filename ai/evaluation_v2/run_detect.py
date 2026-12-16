"""감지 평가 실행기(병렬). 정책 수정안은 만들지 않고 변경 감지·경로(DATA/HUMAN/NOISE)만 본다.

사용: cd ai && PYTHONPATH=. uv run python -m evaluation_v2.run_detect [--workers 6] [--daily-limit 300] [--rpm 36] [--only ID ...]
보고서: PYTHONPATH=. uv run python -m evaluation_v2.report_detect evaluation_v2/results/raw/eval-v2-detect-<시각>
진행 로그: results/raw/eval-v2-detect-<시각>/progress.log
"""

from __future__ import annotations

import argparse
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import datetime
from pathlib import Path

import httpx

from evaluation_v2.run_pilot import load_scenarios
from evaluation_v2.systems.detect import EXTRA, SYSTEMS
from evaluation_v2.systems.llm_util import LLM_STATE, REPO
from evaluation_v2.systems.value import VALUE

HERE = Path(__file__).parent
SCENARIO_LIMIT_S = 15 * 60


def make_client(stack, daily_limit, workers, rpm):
    from llm.client import NEMOTRON_NVIDIA, LlmSettings, build_llm_client

    st = LlmSettings.from_repo(
        REPO,
        enabled=True,
        api=NEMOTRON_NVIDIA.api.name,
        daily_limits={NEMOTRON_NVIDIA.api.name: daily_limit},
        models=(NEMOTRON_NVIDIA,),
        concurrency=workers,
        nvidia_requests_per_minute=rpm,
        slot_wait_s=900.0,
        key_wait_s=900.0,
    )
    client, why = build_llm_client(st, LLM_STATE, stack.enter_context(httpx.Client()))
    if client is None:
        raise RuntimeError(f"LLM 클라이언트를 만들 수 없다: {why}")
    stack.enter_context(client)
    return client


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--daily-limit", type=int, default=300)
    ap.add_argument("--rpm", type=int, default=36)
    ap.add_argument(
        "--reserve", type=int, help="진행 중 1건당 남겨 둘 요청 수(기본: Pure LLM 2, Yakgwa 4)"
    )
    ap.add_argument("--only", nargs="*")
    ap.add_argument(
        "--scenarios-dir", type=Path, nargs="+", help="시나리오 JSON 폴더(기본 scenarios/)"
    )
    ap.add_argument("--prefix", default="eval-v2-detect", help="결과 폴더 이름 앞부분")
    ap.add_argument(
        "--no-daily-limit",
        action="store_true",
        help="일일 한도 보호·카운터 한도를 사실상 끈다(분당 한도는 유지)",
    )
    ap.add_argument("--tag", default="", help="결과 폴더 이름에 붙일 구분(예: heldout-before)")
    ap.add_argument("--systems", nargs="*", default=list(SYSTEMS))
    a = ap.parse_args()
    if a.no_daily_limit:
        a.daily_limit = 10**9
    if a.scenarios_dir:
        scenarios = [
            json.loads(p.read_text(encoding="utf-8"))
            for d in a.scenarios_dir
            for p in sorted(d.glob("*.json"))
        ]
        scenarios = [x for x in scenarios if not a.only or x["id"] in a.only]
    else:
        scenarios = load_scenarios(a.only)
    run_dir = (
        HERE
        / "results"
        / "raw"
        / datetime.now().strftime(f"{a.prefix}-{a.tag + '-' if a.tag else ''}%Y%m%d-%H%M%S")
    )
    run_dir.mkdir(parents=True)
    import checker

    log, lock = open(run_dir / "progress.log", "a", encoding="utf-8", buffering=1), threading.Lock()

    def say(m):
        with lock:
            log.write(f"{datetime.now():%H:%M:%S} {m}\n")

    ALL = SYSTEMS | EXTRA | VALUE
    skipped = {k: {} for k in ALL}
    t0 = time.monotonic()
    with ExitStack() as stack:
        client = make_client(stack, a.daily_limit, a.workers, a.rpm)
        budget, start = client.budgets["nvidia"], client.usage.requests
        say(f"checker 경로: {checker.__file__}")
        say(
            f"시작 시나리오 {len(scenarios)}건 workers={a.workers} rpm={a.rpm} 한도 {a.daily_limit} 오늘 이미 사용 {budget.used}"
        )
        for name in a.systems:
            fn, need = ALL[name]
            need = a.reserve if (a.reserve and need) else need
            (run_dir / name).mkdir(exist_ok=True)
            inflight = [0]

            def one(s, name=name, fn=fn, need=need, inflight=inflight):
                if need:
                    with lock:
                        remaining = a.daily_limit - budget.used
                        if remaining < need * (inflight[0] + 1):
                            return (
                                "skip",
                                f"일일 한도 보호: 남은 요청 {remaining}회, 진행 중 {inflight[0]}건 x 시나리오당 약 {need}회 필요(한도 {a.daily_limit}, 올리지 않음)",
                            )
                        inflight[0] += 1
                try:
                    box = {}

                    def work():
                        try:
                            box["r"] = fn(s, client if need else None)
                        except Exception as exc:  # noqa: BLE001
                            box["r"] = {
                                "status": "failed",
                                "route": None,
                                "changes": [],
                                "llm_calls": 0,
                                "tokens": {"prompt": 0, "completion": 0},
                                "seconds": 0.0,
                                "raw": {"error": f"{type(exc).__name__}: {exc}"[:600]},
                            }

                    th = threading.Thread(target=work, daemon=True)
                    th.start()
                    th.join(SCENARIO_LIMIT_S)
                    r = (
                        box.get("r")
                        if not th.is_alive()
                        else {
                            "status": "failed",
                            "route": None,
                            "changes": [],
                            "llm_calls": 0,
                            "tokens": {"prompt": 0, "completion": 0},
                            "seconds": float(SCENARIO_LIMIT_S),
                            "raw": {"error": "timeout: 시나리오 상한 15분 초과", "timeout": True},
                        }
                    )
                    err = str(r["raw"].get("error", "")) + json.dumps(
                        r["raw"].get("attempts", []), ensure_ascii=False
                    )
                    if "BudgetExhausted" in err or "요청 한도" in err:
                        return "skip", "일일 한도 소진으로 중단: " + err[:120]
                    (run_dir / name / f"{s['id']}.json").write_text(
                        json.dumps(r, ensure_ascii=False, indent=1, default=str), encoding="utf-8"
                    )
                    say(
                        f"{name:10s} {s['id']:44s} {r['status']:6s} route={r['route']} calls={r['llm_calls']} {r['seconds']}s"
                    )
                    return "ok", r
                finally:
                    if need:
                        with lock:
                            inflight[0] -= 1

            with ThreadPoolExecutor(a.workers) as pool:
                for s, (k, v) in zip(scenarios, pool.map(one, scenarios)):
                    if k == "skip":
                        skipped[name][s["id"]] = v
            say(
                f"{name} 끝: 건너뜀 {len(skipped[name])}, 누적 요청 {client.usage.requests - start}, 경과 {time.monotonic() - t0:.0f}s"
            )
        used, tok = (
            client.usage.requests - start,
            {"prompt": client.usage.prompt_tokens, "completion": client.usage.completion_tokens},
        )
    (run_dir / "meta.json").write_text(
        json.dumps(
            {
                "skipped": skipped,
                "requests_used": used,
                "tokens": tok,
                "elapsed_s": round(time.monotonic() - t0),
                "workers": a.workers,
                "daily_limit": a.daily_limit,
                "model": "nvidia/nemotron-3.5-super-vl-120b-a12b",
                "repeats": 1,
            },
            ensure_ascii=False,
            indent=1,
        ),
        encoding="utf-8",
    )
    say(f"완료 요청 {used}회 {time.monotonic() - t0:.0f}s")
    print(run_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
