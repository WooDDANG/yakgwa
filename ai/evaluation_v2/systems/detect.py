"""감지 평가용 시스템 4종. 출력: {route: DATA|HUMAN|NOISE, status: ok|failed, changes: [...], llm_calls, tokens, seconds, raw}.

정책 수정안은 만들지 않는다. route 정의: DATA=규칙 값 변경으로 인식, HUMAN=사람 판단 요청, NOISE=알릴 필요 없음.
"""

from __future__ import annotations

import difflib
import json
import re
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

from checker.capabilities import CAPABILITIES_REF, Capabilities
from checker.compare import compare
from checker.config import Source
from checker.pipeline import run as pipeline_run
from checker.replay import pages_client
from checker.report import build_report
from checker.rules import load_rules
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from checker.triage import triage
from checker.triage_models import load_logic_types
from evaluation_v2.harness.policy import build_files
from evaluation_v2.systems.yakgwa import SYNTH_SOURCE, _html, _page, _repo
from patcher import official


class Counting:
    """스레드마다 따로 호출 수·토큰을 세는 클라이언트 감싸개(병렬 실행에서 전역 카운터 차이는 못 쓴다)."""

    def __init__(self, client):
        self._c, self.calls, self.prompt, self.completion = client, 0, 0, 0

    def complete_json(self, *a, **k):
        ans = self._c.complete_json(*a, **k)
        self.calls += 1
        self.prompt += ans.prompt_tokens
        self.completion += ans.completion_tokens
        return ans

    def __getattr__(self, name):
        return getattr(self._c, name)

    def spent(self):
        return {
            "llm_calls": self.calls,
            "tokens": {"prompt": self.prompt, "completion": self.completion},
        }


def _out(route, changes=(), raw=None, status="ok", cc: Counting | None = None, started=None):
    spent = cc.spent() if cc else {"llm_calls": 0, "tokens": {"prompt": 0, "completion": 0}}
    return {
        "status": status,
        "route": route,
        "changes": list(changes),
        **spent,
        "seconds": round(time.monotonic() - started, 2) if started else 0.0,
        "raw": raw or {},
    }


def static(scenario, client=None):
    return _out("NOISE", raw={"note": "항상 변경 없음"}, started=time.monotonic())


# --- Rule-based: 줄 diff 후 숫자·단위·금지/허가 키워드가 바뀌면 DATA, 아니면 NOISE ---
NUM = re.compile(
    r"\d+(?:[.,]\d+)?\s*(?:mg|kg|g|%|months?|weeks?|days?|mL|ml|日|か月|ヶ月|週間|年)?", re.I
)
KEYS = re.compile(
    r"prohibit|not allowed|not permitted|forbid|ban|permit|allow|approv|permission|certificate|must|require|only|禁止|許可|承認|不可|必要|認め",
    re.I,
)


def _norm(text):
    return [re.sub(r"\s+", " ", l).strip().lower() for l in text.splitlines() if l.strip()]


def rule_based(scenario, client=None):
    started = time.monotonic()
    old, new = _norm(scenario["old_doc"]), _norm(scenario["new_doc"])
    removed = [
        l
        for l in difflib.unified_diff(old, new, lineterm="", n=0)
        if l[:1] == "-" and l[:3] != "---"
    ]
    added = [
        l
        for l in difflib.unified_diff(old, new, lineterm="", n=0)
        if l[:1] == "+" and l[:3] != "+++"
    ]
    on, nn = sorted(NUM.findall(" ".join(removed))), sorted(NUM.findall(" ".join(added)))
    ok_, nk = sorted(KEYS.findall(" ".join(removed))), sorted(KEYS.findall(" ".join(added)))
    hit = on != nn or ok_ != nk
    return _out(
        "DATA" if hit else "NOISE",
        raw={
            "removed": removed[:20],
            "added": added[:20],
            "numbers": [on, nn],
            "keywords": [ok_, nk],
        },
        started=started,
    )


# --- Pure LLM ---
CH = {
    "type": "object",
    "properties": {
        "ingredient": {"type": "string"},
        "rule_type": {"type": "string"},
        "old_value": {"type": ["string", "number", "null"]},
        "new_value": {"type": ["string", "number", "null"]},
        "unit": {"type": ["string", "null"]},
    },
    "required": ["ingredient", "rule_type", "old_value", "new_value", "unit"],
    "additionalProperties": False,
}
SCHEMA = {
    "type": "object",
    "properties": {
        "changed": {"type": "boolean"},
        "route": {"type": "string", "enum": ["DATA", "HUMAN", "NOISE"]},
        "summary": {"type": "string"},
        "changes": {"type": "array", "items": CH},
    },
    "required": ["changed", "route", "summary", "changes"],
    "additionalProperties": False,
}
SYSTEM = """You monitor official documents about carrying medicines into Japan and decide whether a machine-readable policy needs attention.
You get the previous and the new version of a document excerpt and the current policy rule files (JSON).
Return route:
- DATA: the document changed a rule value the policy can express (a limit, a unit-converted limit, a prohibition/permission, a rule that is added or removed, a validity period), and you can state ingredient, rule type, old and new value. Put one entry per changed rule in "changes" (ingredient as an INN name in lowercase, rule_type one of prohibited, no_restriction_found, approval_required, requires_review, quantity_limit, concentration_limit, days_supply_limit, count_limit; values in the unit the policy uses, unit e.g. mg, %, days; null when there is no value).
- HUMAN: something that may matter changed but a person must judge it (ambiguous or discretionary wording, no number, document requirements such as language/forms/envelopes, exceptions for particular travellers, anything the policy cannot express). "changes" is empty.
- NOISE: no policy-relevant change (same value restated in another unit, wording, contact details, opening hours, layout). "changes" is empty.
Set changed=false only for NOISE. Never guess a value the document does not state."""


def pure_llm(scenario, client):
    started = time.monotonic()
    cc = Counting(client)
    files = {
        p: json.loads(b)
        for p, b in build_files(scenario["base_policy"]["files"]).items()
        if p.startswith("regulations/")
    }
    msgs = [
        {"role": "system", "content": SYSTEM},
        {
            "role": "user",
            "content": f"PREVIOUS DOCUMENT:\n{scenario['old_doc']}\n\nNEW DOCUMENT:\n{scenario['new_doc']}\n\nCURRENT POLICY FILES:\n{json.dumps(files, ensure_ascii=False, indent=1)}",
        },
    ]
    attempts = []
    for _ in range(2):
        try:
            data = cc.complete_json(msgs, "change_detection", SCHEMA, max_tokens=8000).data
            attempts.append({"data": data})
            if data["route"] not in ("DATA", "HUMAN", "NOISE") or not isinstance(
                data["changes"], list
            ):
                raise ValueError("스키마 위반")
            return _out(
                data["route"],
                data["changes"] if data["route"] == "DATA" else [],
                {"attempts": attempts},
                cc=cc,
                started=started,
            )
        except Exception as exc:  # noqa: BLE001 - 형식·호출 오류 1회 재시도
            attempts.append({"error": f"{type(exc).__name__}: {exc}"[:400]})
    return _out(None, raw={"attempts": attempts}, status="failed", cc=cc, started=started)


# --- Naive: 정책·분류·스키마 설명 없이 '그냥 어떤지 봐줘'. 프롬프트는 첫 버전으로 고정(결과를 보고 고치지 않는다). SYSTEMS 기본 목록에는 넣지 않는다 ---
NAIVE_SCHEMA = {
    "type": "object",
    "properties": {"changed": {"type": "boolean"}, "summary": {"type": "string"}},
    "required": ["changed", "summary"],
    "additionalProperties": False,
}
NAIVE_USER = (
    "다음은 일본에 의약품을 가지고 들어가는 규정을 다룬 공식 문서의 이전 버전과 새 버전입니다. 의약품 반입 규정에 영향을 주는 변경이 있나요?\n\n"
    "PREVIOUS DOCUMENT:\n{old}\n\nNEW DOCUMENT:\n{new}"
)


def naive(scenario, client):
    started = time.monotonic()
    cc = Counting(client)
    msgs = [
        {"role": "system", "content": "You are a helpful assistant."},
        {
            "role": "user",
            "content": NAIVE_USER.format(old=scenario["old_doc"], new=scenario["new_doc"]),
        },
    ]
    attempts = []
    for _ in range(2):
        try:
            data = cc.complete_json(msgs, "change_check", NAIVE_SCHEMA, max_tokens=8000).data
            attempts.append({"data": data})
            if not isinstance(data["changed"], bool):
                raise ValueError("스키마 위반")
            return _out(
                "FLAGGED" if data["changed"] else "NOISE",
                raw={"attempts": attempts},
                cc=cc,
                started=started,
            )
        except Exception as exc:  # noqa: BLE001 - 형식·호출 오류 1회 재시도
            attempts.append({"error": f"{type(exc).__name__}: {exc}"[:400]})
    return _out(None, raw={"attempts": attempts}, status="failed", cc=cc, started=started)


# --- Yakgwa: 보관본 수집 -> 비교 -> 분류(triage)까지만. 연구·Delta·admit·정책 수정은 하지 않는다 ---
def yakgwa(scenario, client):
    started = time.monotonic()
    cc = Counting(client)
    raw: dict = {}
    with tempfile.TemporaryDirectory() as t, ExitStack() as stack:
        tmp = Path(t)
        try:
            root, _ = _repo(tmp, scenario)
            if scenario["archive"]:
                a = scenario["archive"]
                source = default_directory().resolve(a["source"]).collection
                old_b, new_b = _page(a["old"]), _page(a["new"])
            else:
                rec = default_directory().resolve(SYNTH_SOURCE).collection
                source = Source(
                    id=rec.id, country=rec.country, url=rec.url, kind="html", selectors=("body",)
                )
                old_b, new_b = _html(scenario["old_doc"]), _html(scenario["new_doc"])
            (tmp / "old.html").write_bytes(old_b)
            (tmp / "new.html").write_bytes(new_b)
            store = SnapshotStore(tmp / "state")
            oc = stack.enter_context(pages_client({source.id: tmp / "old.html"}, [source]))
            nc = stack.enter_context(pages_client({source.id: tmp / "new.html"}, [source]))
            policy_root = root / "data" / "policies"
            official.collect(
                [source],
                fetch_client=oc,
                llm_client=None,
                llm_reason="기준 판 심기",
                store=store,
                policy_root=policy_root,
                emit=lambda s, m: None,
                delay=0,
            )
            # official.collect의 앞부분(수집·비교·triage·보고서)만. 뒤의 출처 점검 번역·요약 호출(build_source_checks)은 감지와 무관해 뺀다
            checked_at, outcomes = pipeline_run([source], nc, store, delay=0)
            ruleset = load_rules(policy_root)
            comparison = compare(outcomes, {source.id: source}, ruleset, checked_at)
            capf = policy_root.parent.parent / CAPABILITIES_REF
            llm = triage(
                outcomes,
                comparison,
                ruleset,
                {source.id: source},
                cc,
                checked_at,
                "LLM 없음",
                capabilities=Capabilities.load(capf) if capf.is_file() else None,
                logic_types=load_logic_types(policy_root),
            )
            rep = build_report(
                checked_at, outcomes, comparison, ruleset.release, llm, ruleset.loaded()
            )
            raw["check_result"] = {
                k: rep.get(k) for k in ("changes", "needs_review", "llm_dismissed", "source_alerts")
            }
            raw["hunks"] = sum(len(o.hunks) for o in outcomes)
            route = "DATA" if rep["changes"] else "HUMAN" if rep["needs_review"] else "NOISE"
            return _out(route, rep["changes"], raw, cc=cc, started=started)
        except Exception as exc:  # noqa: BLE001
            raw["error"] = f"{type(exc).__name__}: {exc}"[:800]
            return _out(None, raw=raw, status="failed", cc=cc, started=started)


SYSTEMS = {
    "static": (static, 0),
    "rule_based": (rule_based, 0),
    "pure_llm": (pure_llm, 2),
    "yakgwa": (yakgwa, 4),
}
EXTRA = {"naive": (naive, 2)}  # 명시적으로 --systems naive 일 때만 실행
