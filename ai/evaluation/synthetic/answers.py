"""채점에 쓰는 AI의 답을 결과 폴더의 answers.jsonl에 모으고 읽는다.

전체 앱으로 돌린 실행(run.py)의 답은 실행 폴더(저장소 루트 reports/runs/<실행 ID>/)에 남는데, 이
폴더는 Git에 올리지 않는다. 그래서 채점에 쓰는 부분만 answers.jsonl로 옮겨 둔다. 이 파일만 있으면
모델도 서버도 없이 다시 채점할 수 있다. 점검기만 돌린 실행(run_checker.py)은 답을 여기에 바로 쓴다.
"""

from __future__ import annotations

import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
RUNS = REPO / "reports" / "runs"
CHECK_KEYS = ("changes", "needs_review", "llm_dismissed", "noise_ignored", "llm_usage")
PLAN_KEYS = ("item", "branch", "regulation_ids", "logic_types", "ai_logic_type")
DELTA_KEYS = ("target_rule_id", "status", "route", "changed_files")


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def read_lines(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def write_lines(path: Path, rows: list[dict]) -> None:
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    path.write_text(text, encoding="utf-8")


def collect(run: dict, reports: Path) -> dict:
    """runs.jsonl의 실행 하나를 실행 폴더에서 읽어 채점에 쓰는 부분만 옮긴다."""
    folder = reports / run["run_id"]
    inner = folder / run["run_id"]
    result = read_json(folder / "result.json")
    check = read_json(inner / "logs" / "check-result.json")
    proposal = read_json(inner / "proposal.json")
    patch = inner / "patch.diff"
    if not check:
        raise FileNotFoundError(f"{run['case']} {run['round']}회차의 실행 폴더가 없다: {folder}")
    return {
        "case": run["case"],
        "round": run["round"],
        "run_id": run["run_id"],
        "result": result.get("result") or result.get("status"),
        "error": result.get("error"),
        "check": {key: check.get(key) for key in CHECK_KEYS},
        "plans": [
            {key: plan.get(key) for key in PLAN_KEYS}
            for plan in read_json(inner / "logic-plans.json").get("plans") or []
        ],
        "deltas": [
            {key: d.get(key) for key in DELTA_KEYS} for d in proposal.get("delta_results") or []
        ],
        "escalations": [e.get("reason") for e in proposal.get("escalations") or []],
        "validated": any(
            a.get("kind") == "SANDBOX" and a.get("ok")
            for a in proposal.get("validation_attempts") or []
        ),
        "patch": patch.read_text(encoding="utf-8") if patch.exists() else "",
    }


def load(out: Path, reports: Path = RUNS) -> list[dict]:
    """결과 폴더의 답을 실행 순서대로. runs.jsonl에만 있는 실행은 실행 폴더에서 모아 저장한다."""
    path = out / "answers.jsonl"
    if not path.exists() and not (out / "runs.jsonl").exists():
        raise SystemExit(f"결과 폴더에 answers.jsonl도 runs.jsonl도 없다: {out}")
    stored = read_lines(path)
    known = {row["run_id"] for row in stored if row.get("run_id")}
    missing = [run for run in read_lines(out / "runs.jsonl") if run["run_id"] not in known]
    if missing:
        stored += [collect(run, reports) for run in missing]
        write_lines(path, stored)
    return stored
