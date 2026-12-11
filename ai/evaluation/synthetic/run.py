"""가상 변경 사례를 전체 앱으로 재생한다.

BE의 run:start --replay가 AI 실행 API에 요청하고, AI는 점검과 수정안 단계를 실제 운영과 똑같이
거친다. 사례마다 실행이 끝날 때까지 기다린다.

    uv run python -m evaluation.synthetic.build   # 먼저 재생 목록에 사례를 올린다(커밋하지 않음)
    uv run python -m evaluation.synthetic.run --out <결과 폴더> [--repeat 3] [사례 ID...]
    uv run python -m evaluation.synthetic.score --out <결과 폴더>

필요한 것: 이 저장소에서 BE(BE_PORT)와 AI 실행 API(AI_SERVICE_URL, YAKGWA_ALLOW_REPLAY=1)가 떠
있고, 환경에 DATABASE_URL·AI_SERVICE_URL·AI_INTERNAL_TOKEN이 있어야 한다. 실행마다 한 줄씩 결과
폴더의 runs.jsonl에 쌓인다. 나눠 돌릴 때는 --first-round로 이어지는 회차 번호를 준다.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import tomllib
import urllib.request
from pathlib import Path

AI = Path(__file__).resolve().parents[2]
REPO = AI.parent
HERE = Path(__file__).resolve().parent
STARTED = re.compile(r"유지보수 실행을 시작했습니다: ([0-9a-f-]{36})")


def run_status(run_id: str) -> dict:
    request = urllib.request.Request(
        f"{os.environ['AI_SERVICE_URL']}/runs/{run_id}",
        headers={"x-internal-token": os.environ["AI_INTERNAL_TOKEN"]},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def start(case_id: str) -> str:
    # AI는 한 번에 실행 하나: 앞 실행이 끝나 정리될 때까지 다시 시도한다
    for _attempt in range(60):
        done = subprocess.run(
            ["pnpm", "--dir", "be", "run", "run:start", "--replay", case_id],
            cwd=REPO,
            capture_output=True,
            text=True,
            timeout=120,
        )
        found = STARTED.search(done.stdout + done.stderr)
        if found:
            return found.group(1)
        time.sleep(5)
    raise RuntimeError(f"{case_id}: 실행을 시작하지 못했다: {(done.stdout + done.stderr)[-400:]}")


def wait(run_id: str, limit: float = 1800) -> dict:
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        try:
            status = run_status(run_id)
        except OSError:
            status = {}
        if status.get("status") in ("DONE", "ERROR", "FAILED", "CANCELLED", "TIMEOUT"):
            return status
        time.sleep(5)
    return {"status": "TIMEOUT"}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("cases", nargs="*")
    parser.add_argument("--repeat", type=int, default=1)
    # 나눠 돌릴 때(예: 하루 요청 한도) 이어지는 회차 번호부터 센다
    parser.add_argument("--first-round", type=int, default=1)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    cases = tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]
    ids = args.cases or [c["id"] for c in cases]
    args.out.mkdir(parents=True, exist_ok=True)
    log = args.out / "runs.jsonl"
    total = len(ids) * args.repeat
    print(f"사례 {len(ids)}건 × {args.repeat}회 = 실행 {total}건", flush=True)
    n = 0
    for round_no in range(args.first_round, args.first_round + args.repeat):
        for case_id in ids:
            n += 1
            began = time.monotonic()
            run_id = start(case_id)
            status = wait(run_id)
            line = {
                "case": case_id,
                "round": round_no,
                "run_id": run_id,
                "status": status.get("status"),
                "result": status.get("result"),
                "error": status.get("error"),
                "seconds": round(time.monotonic() - began, 1),
            }
            with log.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(line, ensure_ascii=False) + "\n")
            print(
                f"[{n}/{total}] {case_id} → {line['result'] or line['status']}"
                f" ({line['seconds']}s)",
                flush=True,
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
