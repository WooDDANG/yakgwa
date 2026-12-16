"""시나리오 하나의 최종 정책 사본으로 decision_tests를 판정한다."""

from __future__ import annotations

import json

from evaluation_v2.harness.policy import apply_changes, build_files, simulate


def judge(scenario: dict, changes: dict[str, str | None]) -> dict:
    """changes(경로->새 JSON 문자열/None)를 적용해 판정. 반환: {'parse_ok', 'errors', 'verdicts': {테스트 id: 상태}}."""
    files = apply_changes(build_files(scenario["base_policy"]["files"]), changes)
    report = simulate(files, [t["fixture"] for t in scenario["decision_tests"]])
    if not report["ok"]:
        return {"parse_ok": False, "errors": report["errors"], "verdicts": {}}
    verdicts = {
        r["fixtureId"]: (r["verdict"]["status"] if r["verdict"] else "ERROR")
        for r in report["results"]
    }
    return {"parse_ok": True, "errors": [], "verdicts": verdicts}


def expected_changes(scenario: dict) -> dict[str, str | None]:
    if scenario["expected"]["action"] != "auto_update":
        return {}
    return {
        p: (None if v is None else json.dumps(v, ensure_ascii=False))
        for p, v in scenario["expected"]["files"].items()
    }
