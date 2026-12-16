"""Pure LLM: 이전·이후 문서 + 기존 정책 JSON + 출력 스키마를 한 번에 주고 정책 JSON 수정안을 받는다.

연구 도구·가드·분류 없음. 형식 오류(JSON 아님·스키마 위반·빈 응답)는 1회 재시도한다.
"""

from __future__ import annotations

import json
import time

from evaluation_v2.harness.policy import build_files
from evaluation_v2.systems.llm_util import snapshot, spent
from llm.client import LlmError

SCHEMA = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["update", "no_change", "escalate"]},
        "reason": {"type": "string"},
        "files": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "op": {"type": "string", "enum": ["write", "delete"]},
                    "content": {"type": "string"},
                },
                "required": ["path", "op", "content"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["decision", "reason", "files"],
    "additionalProperties": False,
}

SYSTEM = """You maintain a machine-readable import-regulation policy for travellers carrying medicines into Japan.
You get the previous and the new version of an official document excerpt and the current policy rule files (JSON).
Decide whether the policy must change and, if so, return the complete new content of each changed or new rule file.

Policy file rules:
- Path is regulations/JP/<rule-id>.json (rule-id: lowercase letters, digits, hyphens). Keep every field you do not need to change, including evidence.
- ruleType is one of: prohibited, no_restriction_found, approval_required, requires_review, quantity_limit, concentration_limit, days_supply_limit, count_limit.
- quantity_limit parameters: maximum (number), unit ("mg"), onExceed (APPROVAL_REQUIRED or PROHIBITED), requiredProcedure. concentration_limit: maximum in percent. days_supply_limit: maxDays in days.
- Store values in the unit the existing rule uses. Convert units exactly (1 g = 1000 mg, 1 month = 30 days). If the document only restates the same value in another unit or changes wording, contact details or opening hours, the policy does not change.
- To add a rule, write a new file with direction, effectiveFrom, effectiveTo, target, ruleType, parameters and evidence. To remove a rule, use op "delete" (content "").
- Every evidence quote must be an exact excerpt of the new document or the existing evidence.
- The engine cannot express document requirements (language, issue date, forms, envelopes), discretionary statements without a number, or exceptions for particular travellers. If the change is uncertain, ambiguous or not expressible, answer decision "escalate" with no files. Never guess a value that the document does not state.
- decision "no_change" means the policy stays as it is. Output every file's content as a JSON string.
"""


def _prompt(scenario: dict) -> list[dict]:
    files = {
        p: json.loads(b)
        for p, b in build_files(scenario["base_policy"]["files"]).items()
        if p.startswith("regulations/")
    }
    body = (
        f"PREVIOUS DOCUMENT:\n{scenario['old_doc']}\n\nNEW DOCUMENT:\n{scenario['new_doc']}\n\n"
        f"CURRENT POLICY FILES:\n{json.dumps(files, ensure_ascii=False, indent=1)}"
    )
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": body}]


def _parse(data: dict) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for f in data["files"]:
        if f["op"] == "delete":
            out[f["path"]] = None
        else:
            json.loads(f["content"])  # 형식 오류면 예외
            out[f["path"]] = f["content"]
    return out


def run(scenario: dict, client) -> dict:
    started, before = time.monotonic(), snapshot(client)
    messages, raw, files, status = _prompt(scenario), {"attempts": []}, {}, "failed"
    for attempt in range(2):
        try:
            answer = client.complete_json(messages, "policy_patch", SCHEMA, max_tokens=8000)
            raw["attempts"].append({"data": answer.data})
            files = _parse(answer.data)
            decision = answer.data["decision"]
            status = "escalated" if decision == "escalate" else "updated"
            if decision != "update":
                files = {}
            break
        except (LlmError, ValueError, KeyError, TypeError) as exc:  # 형식·호출 오류는 1회 재시도
            raw["attempts"].append({"error": f"{type(exc).__name__}: {exc}"[:500]})
            files, status = {}, "failed"
    return {
        "status": status,
        "files": files,
        **spent(client, before),
        "seconds": round(time.monotonic() - started, 1),
        "raw": raw,
    }
