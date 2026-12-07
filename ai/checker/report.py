"""변경 보고서(JSON) 작성.

형식은 docs/architecture/약과 규정 데이터 중심 유지보수 구조 제안.md 4장을 따른다.
- changes: 규칙 데이터에 적용할 추가·수정·삭제(표 비교로 값까지 정해진 것)
- needs_review: 사람이 판단할 것. 바뀐 본문은 LLM이 먼저 분류하고(checker/triage.py),
  LLM을 쓰지 못한 출처는 TEXT_CHANGED로 그대로 남긴다.
- llm_dismissed: LLM이 '문구만 바뀜'·'규칙 아님'으로 분류하고 코드 검사를 통과한 구간
- table_changes: 표 출처의 판끼리 행 단위 차이(규칙과 관계없이 참고용 사실)
- rule_coverage: 표의 행 중 규칙 데이터에 있는 성분의 수
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

from checker.compare import Comparison, public
from checker.pipeline import Outcome
from checker.triage import TriageResult


def _table_change(outcome: Outcome) -> dict:
    diff = outcome.row_changes or {}
    return {
        "source_id": outcome.source_id,
        "source_url": outcome.fetched_url or outcome.url,
        "edition": outcome.edition,
        "counts": {name: len(items) for name, items in diff.items()},
        "added": [public(row) for row in diff.get("added", [])],
        "removed": [public(row) for row in diff.get("removed", [])],
        "updated": [
            {
                "name": item["new"]["name"],
                "fields": item["fields"],
                "old_text": item["old"]["text"],
                "new_text": item["new"]["text"],
            }
            for item in diff.get("updated", [])
        ],
        "split": [
            {"old": public(item["old"]), "new": [public(row) for row in item["new"]]}
            for item in diff.get("split", [])
        ],
        "merged": [
            {
                "old": [public(row) for row in item["old"]],
                "new": [public(row) for row in item["new"]],
            }
            for item in diff.get("merged", [])
        ],
        "possible_renames": [
            {
                "old_name": item["old"]["name"],
                "new_name": item["new"]["name"],
                "similarity": item["similarity"],
                "fields": item["fields"],
            }
            for item in diff.get("possible_renames", [])
        ],
    }


def build_report(
    checked_at: str,
    outcomes: list[Outcome],
    comparison: Comparison | None = None,
    base_release: str | None = None,
    llm: TriageResult | None = None,
    rules_loaded: dict | None = None,
) -> dict:
    comparison = comparison or Comparison()
    llm = llm or TriageResult()
    statuses = Counter(o.status for o in outcomes)
    text_changes = [
        {
            "type": "TEXT_CHANGED",
            "source_id": o.source_id,
            "source_url": o.fetched_url or o.url,
            "hunks": o.hunks,
            **({"llm_status": llm.skipped[o.source_id]} if o.source_id in llm.skipped else {}),
        }
        for o in outcomes
        if o.hunks and o.source_id not in llm.handled_sources
    ]
    compare_reviews = [
        {**item, "llm_status": llm.skipped[item["source_id"]]}
        if item.get("reason") == "NOTE_CHANGED" and item["source_id"] in llm.skipped
        else item
        for item in comparison.needs_review
        if not llm.replaces(item)
    ]
    needs_review = text_changes + compare_reviews + llm.needs_review
    changes = comparison.changes + llm.changes
    table_changes = [_table_change(o) for o in outcomes if o.row_changes]
    summary = {
        key: statuses.get(key, 0)
        for key in ("changed", "unchanged", "not_modified", "noise_only", "baseline", "error")
    }
    summary["rule_changes"] = len(changes)
    summary["needs_review"] = len(needs_review)
    summary["llm_dismissed"] = len(llm.dismissed)
    return {
        "report_id": checked_at.replace(":", "-"),
        "checked_at": checked_at,
        "base_release": base_release,
        "rules_loaded": rules_loaded,
        "sources_checked": len(outcomes),
        "summary": summary,
        "changes": changes,
        "needs_review": needs_review,
        "llm_dismissed": llm.dismissed,
        "table_changes": table_changes,
        "rule_coverage": comparison.coverage,
        "source_alerts": [alert for o in outcomes for alert in o.alerts],
        "noise_ignored": statuses.get("noise_only", 0),
        "llm_calls": llm.usage.get("requests", 0),
        "llm_usage": llm.usage or None,
    }


def write_report(report: dict, reports_dir: Path) -> Path:
    reports_dir.mkdir(parents=True, exist_ok=True)
    path = reports_dir / f"{report['report_id']}.json"
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return path
