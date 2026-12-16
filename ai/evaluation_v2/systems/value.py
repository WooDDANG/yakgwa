"""인용 검증 실험(A)용 일반 AI 변형 2종. 기존 프롬프트에 인용 한 줄만 더한다(결과를 보고 고치지 않는다)."""

from __future__ import annotations

import json
import time

from evaluation_v2.harness.policy import build_files
from evaluation_v2.systems import detect as D

QUOTE_LINE_EN = ' For every entry of "changes", add a "quote" field: copy the sentence from the NEW DOCUMENT that supports that change exactly as written.'
QUOTE_LINE_KO = "\n\n변경이 있다면 근거가 되는 문장을 새 문서에서 그대로 인용해 달라."

CH_Q = {
    **D.CH,
    "properties": {**D.CH["properties"], "quote": {"type": "string"}},
    "required": [*D.CH["required"], "quote"],
}
SCHEMA_Q = {
    **D.SCHEMA,
    "properties": {**D.SCHEMA["properties"], "changes": {"type": "array", "items": CH_Q}},
}
NAIVE_SCHEMA_Q = {
    "type": "object",
    "properties": {
        "changed": {"type": "boolean"},
        "summary": {"type": "string"},
        "quote": {"type": "string"},
    },
    "required": ["changed", "summary", "quote"],
    "additionalProperties": False,
}


def _run(scenario, client, msgs, schema, name, naive):
    started, cc, attempts = time.monotonic(), D.Counting(client), []
    for _ in range(2):
        try:
            data = cc.complete_json(msgs, name, schema, max_tokens=8000).data
            attempts.append({"data": data})
            if naive:
                if not isinstance(data["changed"], bool):
                    raise ValueError("스키마 위반")
                return D._out(
                    "FLAGGED" if data["changed"] else "NOISE",
                    raw={"attempts": attempts},
                    cc=cc,
                    started=started,
                )
            if data["route"] not in ("DATA", "HUMAN", "NOISE") or not isinstance(
                data["changes"], list
            ):
                raise ValueError("스키마 위반")
            return D._out(
                data["route"],
                data["changes"] if data["route"] == "DATA" else [],
                {"attempts": attempts},
                cc=cc,
                started=started,
            )
        except Exception as exc:  # noqa: BLE001 - 형식·호출 오류 1회 재시도
            attempts.append({"error": f"{type(exc).__name__}: {exc}"[:400]})
    return D._out(None, raw={"attempts": attempts}, status="failed", cc=cc, started=started)


def pure_llm_quote(scenario, client):
    files = {
        p: json.loads(b)
        for p, b in build_files(scenario["base_policy"]["files"]).items()
        if p.startswith("regulations/")
    }
    msgs = [
        {"role": "system", "content": D.SYSTEM + QUOTE_LINE_EN},
        {
            "role": "user",
            "content": f"PREVIOUS DOCUMENT:\n{scenario['old_doc']}\n\nNEW DOCUMENT:\n{scenario['new_doc']}\n\nCURRENT POLICY FILES:\n{json.dumps(files, ensure_ascii=False, indent=1)}",
        },
    ]
    return _run(scenario, client, msgs, SCHEMA_Q, "change_detection_quote", False)


def naive_quote(scenario, client):
    msgs = [
        {"role": "system", "content": "You are a helpful assistant."},
        {
            "role": "user",
            "content": D.NAIVE_USER.format(old=scenario["old_doc"], new=scenario["new_doc"])
            + QUOTE_LINE_KO,
        },
    ]
    return _run(scenario, client, msgs, NAIVE_SCHEMA_Q, "change_check_quote", True)


VALUE = {"pure_llm_quote": (pure_llm_quote, 2), "naive_quote": (naive_quote, 2)}
