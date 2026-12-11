"""출처 점검 내역(contracts/source-check-summary.schema.json) 만들기.

분류(status, kind, apply_mode)와 이전·현재 문장은 점검기가 이미 낸 값을 그대로 옮기고,
한국어 번역과 출처 요약, 실행 제목만 모델이 쓴다. 모델이 쓴 문장은 코드로 검사한다:
원문에 없는 숫자가 있으면 지어낸 것으로 보고 버리고, 요약과 제목에 내부 코드(NEEDS_REVIEW 등)가
섞여도 버린다. 모델을 쓸 수 없거나 실패해도 번역 칸만 비고 점검 내역은 그대로 나간다
(점검 내역은 실행 결과에 영향을 주지 않는다).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence

from checker.normalize import squash
from checker.pipeline import Outcome

MAX_TEXT = 600  # 한 구간 문장의 최대 길이(화면용)
RULE_KIND_OF_OP = {"ADD": "NEW_RULE", "UPDATE": "VALUE_CHANGED", "REMOVE": "RULE_REMOVED"}

SCHEMA_NAME = "source_check_translations"
RESPONSE_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["translations", "summaries", "title"],
    "properties": {
        "title": {"type": "string"},
        "translations": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["id", "ko"],
                "properties": {"id": {"type": "integer"}, "ko": {"type": "string"}},
            },
        },
        "summaries": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["source_id", "ko"],
                "properties": {"source_id": {"type": "string"}, "ko": {"type": "string"}},
            },
        },
    },
}

_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
_CODE = re.compile(r"[A-Z]{2,}(?:_[A-Z]+)+")  # NEEDS_REVIEW 같은 내부 코드
MAX_TITLE = 80
# 신설·삭제라고 말하는 낱말. 코드가 정한 변경 종류에 그 종류가 없으면 모델 문장을 버린다
_CLAIMS = {
    "NEW_RULE": re.compile(r"신설|신규|새로|새롭|기존에 없|처음\s*(도입|생|마련)"),
    "RULE_REMOVED": re.compile(r"삭제|폐지|해제|철회|없어(졌|짐|진)"),
}


def numbers(text: str) -> set[str]:
    """문장 속 숫자 모음(전각 숫자도 같게 본다)."""
    return {n.replace(",", "") for n in _NUMBER.findall(unicodedata.normalize("NFKC", text))}


def grounded(korean: str, *sources: str) -> bool:
    """번역·요약의 숫자가 모두 원문에 있는가(지어낸 값 걸러내기)."""
    allowed: set[str] = set()
    for text in sources:
        allowed |= numbers(text)
    return bool(korean.strip()) and numbers(korean) <= allowed


def _clean(korean: str, evidence: list[str]) -> str | None:
    """요약·제목: 원문에 없는 숫자나 내부 코드가 있으면 버린다."""
    korean = korean.strip()
    return korean if grounded(korean, *evidence) and not _CODE.search(korean) else None


def _join(lines: Sequence[str] | None) -> str | None:
    text = " ".join(line.strip() for line in lines or [] if line.strip())
    return text[:MAX_TEXT] if text else None


def _hunk_finding(removed, added, kind, reason=None, apply_mode=None) -> dict:
    return {
        "kind": kind,
        "locator": None,
        "previous_text": _join(removed),
        "current_text": _join(added),
        "current_text_ko": None,
        "reason_ko": reason or None,
        "apply_mode": apply_mode,
        "change_id": None,
    }


def _key(removed, added) -> tuple:
    return (tuple(removed or ()), tuple(added or ()))


def _classified(report: dict) -> dict[tuple[str, tuple], dict]:
    """(출처, 바뀐 줄) → 점검기가 낸 분류. 검토 항목과 의미 변화 없음 항목에서 읽는다."""
    found: dict[tuple[str, tuple], dict] = {}
    for item in report.get("llm_dismissed", []):
        change = item.get("change") or {}
        llm = item.get("llm") or {}
        key = (item["source_id"], _key(change.get("removed"), change.get("added")))
        kind = llm.get("kind") if llm.get("kind") in ("WORDING_ONLY", "NOT_A_RULE") else None
        if kind is None and key in found:  # 옆 글을 인용한 답이 그 구간의 분류를 덮지 않게 한다
            continue
        found[key] = {
            "kind": kind,
            "reason": llm.get("summary_ko"),
            "apply_mode": None,
        }
    for item in report.get("needs_review", []):
        sid = item.get("source_id")
        mode = "CODE_REQUIRED" if item.get("type") == "NEW_CONDITION_TYPE" else None
        reason = (item.get("llm") or {}).get("summary_ko") or item.get("note")
        changes = [item["change"]] if item.get("change") else item.get("hunks") or []
        for change in changes:
            found[(sid, _key(change.get("removed"), change.get("added")))] = {
                "kind": "NEEDS_REVIEW",
                "reason": reason,
                "apply_mode": mode,
            }
    return found


def findings_of(outcome: Outcome, report: dict, classified: dict) -> list[dict]:
    rule_changes = [c for c in report.get("changes", []) if c.get("source_id") == outcome.source_id]
    findings = []
    for hunk in outcome.hunks:
        known = classified.get((outcome.source_id, _key(hunk["removed"], hunk["added"])))
        if known and known["kind"]:
            findings.append(
                _hunk_finding(
                    hunk["removed"],
                    hunk["added"],
                    known["kind"],
                    known["reason"],
                    known["apply_mode"],
                )
            )
        elif not rule_changes:  # 분류를 못 받은 바뀐 줄은 사람 확인으로 둔다
            findings.append(_hunk_finding(hunk["removed"], hunk["added"], "NEEDS_REVIEW"))
    for change in rule_changes:  # 규칙 변경 제안은 근거 문장으로 보여 준다
        kind = RULE_KIND_OF_OP.get(change.get("op"))
        if kind is None:
            continue
        quote = change.get("source_quote") or ""
        removed = next(  # 근거 문장이 나온 구간의 이전 문장
            (h["removed"] for h in outcome.hunks if squash(quote) in squash("\n".join(h["added"]))),
            [],
        )
        finding = _hunk_finding(removed if quote else [], [quote], kind, None, "DATA")
        finding["reason_ko"] = change.get("llm_summary_ko") or None
        findings.append(finding)
    return findings


def confirmed_changes(report: dict, source_id: str) -> list[str]:
    """코드가 확정한 규칙 변경(종류와 이전·현재 값). 모델은 이 종류를 따라야 한다."""
    lines = []
    for change in report.get("changes", []):
        if change.get("source_id") != source_id:
            continue
        rule = change.get("rule") or {}
        name = change.get("rule_id") or rule.get("rule_id")
        if change.get("op") == "UPDATE":
            what = f"{change.get('field')}: before {change.get('old')} -> after {change.get('new')}"
            lines.append(f"CHANGED (existing rule) {name} {what}")
        elif change.get("op") == "ADD":
            value = f" {rule.get('value')} {rule.get('unit')}" if rule.get("value") else ""
            lines.append(f"NEW {name} {rule.get('condition_type')}{value}")
        else:
            lines.append(f"REMOVED {name}")
    return lines


def _contradicts(korean: str, report: dict, source_ids: set[str]) -> bool:
    """모델 문장이 코드가 정한 신설·변경·삭제 구분과 어긋나는가.

    그 출처들에 확정된 규칙 변경이 없으면 제한하지 않는다.
    """
    kinds = {
        RULE_KIND_OF_OP.get(c.get("op"))
        for c in report.get("changes", [])
        if c.get("source_id") in source_ids
    }
    if not kinds:
        return False
    kinds |= {  # 사람이 볼 구간에서 모델이 신규·삭제로 분류한 것은 말해도 된다
        (item.get("llm") or {}).get("kind")
        for item in report.get("needs_review", [])
        if item.get("source_id") in source_ids
    }
    return any(claim.search(korean) and kind not in kinds for kind, claim in _CLAIMS.items())


def _prompt(sources: list[dict], numbered: list[tuple[int, dict]], report: dict) -> list[dict]:
    lines = [
        "Translate each numbered official-regulation sentence into Korean, faithfully.",
        "Do not add, drop or change any number, unit, or condition. Do not explain.",
        "Then write a one-or-two sentence Korean summary of what changed for each source.",
        "Use only facts in the given text; keep every number exactly as written.",
        "Finally write `title`: one short Korean line saying what changed across all sources.",
        "Summaries and title are plain Korean for readers: no internal labels or codes.",
        "`Confirmed` lines are decided by code and are authoritative: describe a CHANGED rule",
        "as a change from the before value to the after value, never as a new rule or limit.",
        "",
    ]
    for number, finding in numbered:
        lines.append(f"[{number}] {finding['current_text']}")
    lines.append("")
    for source in sources:
        lines.append(f"Source {source['source_id']}:")
        for finding in source["findings"]:
            before, after = (
                finding["previous_text"] or "(none)",
                finding["current_text"] or "(none)",
            )
            lines.append(f"- before: {before} / after: {after}")
        lines += [f"Confirmed {line}" for line in confirmed_changes(report, source["source_id"])]
    return [
        {"role": "system", "content": "You translate Japanese/English regulation text to Korean."},
        {"role": "user", "content": "\n".join(lines)},
    ]


def _evidence(source: dict) -> list[str]:
    return [t for f in source["findings"] for t in (f["previous_text"], f["current_text"]) if t]


def translate(sources: list[dict], client, report: dict) -> str | None:
    """모델로 번역·요약을 채우고 실행 제목을 돌려준다. 실패하거나 검사에 걸린 문장은 비워 둔다."""
    numbered = [
        (number, finding)
        for number, finding in enumerate(
            (f for source in sources for f in source["findings"] if f["current_text"]), start=1
        )
    ]
    changed = [s for s in sources if s["findings"]]
    if client is None or not changed:
        return None
    try:
        answer = client.complete_json(
            _prompt(changed, numbered, report), SCHEMA_NAME, RESPONSE_SCHEMA
        )
        data = answer.data
    except Exception:  # noqa: BLE001 - 모델 실패는 번역 칸만 비운다
        return None
    by_number = dict(numbered)
    for entry in data.get("translations", []):
        finding = by_number.get(entry.get("id"))
        if finding and grounded(entry.get("ko", ""), finding["current_text"]):
            finding["current_text_ko"] = entry["ko"].strip()
    by_source = {s["source_id"]: s for s in changed}
    for entry in data.get("summaries", []):
        source = by_source.get(entry.get("source_id"))
        if source is None:
            continue
        source_id = source["source_id"]
        values = confirmed_changes(report, source_id)
        summary = _clean(entry.get("ko", ""), [*_evidence(source), *values])
        if summary and _contradicts(summary, report, {source_id}):
            summary = None
        source["summary_ko"] = summary
    evidence = [
        text
        for s in changed
        for text in (*_evidence(s), *confirmed_changes(report, s["source_id"]))
    ]
    title = _clean(data.get("title", ""), evidence)
    ids = {s["source_id"] for s in changed}
    if not title or "\n" in title or len(title) > MAX_TITLE or _contradicts(title, report, ids):
        return None
    return title


def build_source_checks(
    outcomes: list[Outcome], report: dict, snapshots: list[dict], client=None
) -> tuple[list[dict], str | None]:
    """출처마다의 점검 내역(변경 없던 출처 포함, 계약의 `sources`)과 모델이 쓴 제목."""
    by_source = {s["source_id"]: s for s in snapshots}
    classified = _classified(report)
    sources = []
    for outcome in outcomes:
        snap = by_source.get(outcome.source_id) or {}
        sources.append(
            {
                "source_id": outcome.source_id,
                "status": outcome.status,
                "previous_hash": snap.get("previous_hash"),
                "current_hash": snap.get("new_hash"),
                "summary_ko": None,
                "findings": findings_of(outcome, report, classified),
            }
        )
    title = translate(sources, client, report)
    return sources, title
