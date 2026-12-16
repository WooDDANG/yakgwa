"""실험 B: 주입 오류 차단(LLM 호출 없음). 정답 finding을 expected에서 만들고 오류 7종을 기계적으로 주입해
점검기의 `apply_answer`(모델 답을 검사·분류하는 가장 낮은 공개 층: verify -> 라우터)에 직접 넣는다.

사용(수정 전/후는 임포트되는 checker로 정해진다):
  cd ai && PYTHONPATH=. .venv/bin/python -m evaluation_v2.value_inject <결과 폴더> before
  cd <worktree>/ai && PYTHONPATH=<메인 ai> <메인 ai>/.venv/bin/python -m evaluation_v2.value_inject <결과 폴더> after
"""

from __future__ import annotations

import json
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path

import checker
from checker.compare import compare
from checker.config import Source
from checker.normalize import squash
from checker.pipeline import run as pipeline_run
from checker.replay import pages_client
from checker.rules import load_rules
from checker.source_directory import default_directory
from checker.store import SnapshotStore
from checker.triage import apply_answer
from checker.triage_models import build_items
from evaluation_v2.scoring.value import SCALE, changed_lines, unit_values
from evaluation_v2.systems.yakgwa import SYNTH_SOURCE, _html, _page, _repo
from llm.budget import LlmAnswer
from patcher import official

HERE = Path(__file__).parent
ERRORS = [
    "magnitude_x10",
    "magnitude_div10",
    "unit_mass",
    "unit_ratio",
    "unit_period",
    "wrong_ingredient",
    "forged_quote",
    "nearby_quote",
    "condition_drop",
]
CONDITION_SCENARIOS = [
    "syn-90-inexpressible-dosageform",
    "syn-92-inexpressible-stay",
    "held-10-dosageform-split",
    "held-11-period-split",
    "held-12-age-split",
    "held-13-stay-condition",
]
OTHER_INGREDIENTS = [
    "zolpidem",
    "alprazolam",
    "codeine",
    "methylphenidate",
    "triazolam",
    "clonazepam",
]


def num(x):
    return int(x) if float(x).is_integer() else x


def quoted_number(line: str, dim: str, canon: float):
    """인용문에서 정답 값과 같은 '숫자+단위'를 찾아 (숫자 문자열, 단위 문자열)로. 없으면 None."""
    import re

    from evaluation_v2.scoring.value import UNIT, numerals

    text = numerals(line)
    for n, unit in UNIT.findall(text):
        key = re.sub(r"\s+", "", unit.lower()).replace("per", "/")
        key = key if key in SCALE else key.rstrip("s")
        if key in SCALE and SCALE[key][0] == dim and abs(float(n) * SCALE[key][1] - canon) < 1e-6:
            return n, re.sub(r"\s+", "", unit)
    return None


def truth_finding(s: dict):
    """expected에서 정답 finding(모델 답 형태)과 그 정답 인용문. 값 변경·신규 규칙만. 없으면 None."""
    base_files = s["base_policy"]["files"]
    for path, rule in s["expected"]["files"].items():
        if rule is None:
            continue
        base = base_files.get(path)
        p, bp = rule["parameters"], (base or {}).get("parameters", {})
        t = rule["target"]
        ing = (t.get("ingredients") or [""])[0].lower()
        cond = rule["ruleType"]
        key = "maxDays" if "maxDays" in p else "maximum" if "maximum" in p else None
        lines = changed_lines(s)
        if key is None:  # 금지·허가 신규 규칙
            if base is not None or not lines:
                continue
            return (
                {
                    "kind": "NEW_RULE",
                    "condition_type": cond,
                    "ingredient": ing,
                    "old_value": "",
                    "old_unit": "",
                    "new_value": "",
                    "new_unit": "",
                },
                lines[0],
                None,
            )
        unit = (
            "day"
            if key == "maxDays"
            else (p.get("unit") or ("%" if cond == "concentration_limit" else ""))
        )
        dim, k = SCALE[unit]
        new_c = round(float(p[key]) * k, 6)
        if base is not None and key in bp and bp[key] == p[key] and bp.get("unit") == p.get("unit"):
            continue  # 숫자가 안 바뀐 속성 변경(처분 등)은 값 finding으로 못 만든다
        quote = next((l for l in lines if quoted_number(l, dim, new_c)), None)
        if quote is None:
            continue
        nv, nu = quoted_number(quote, dim, new_c)
        ov, ou = (
            (
                str(num(bp[key])),
                "day"
                if key == "maxDays"
                else (bp.get("unit") or ("%" if cond == "concentration_limit" else "")),
            )
            if base is not None and key in bp
            else ("", "")
        )
        return (
            {
                "kind": "VALUE_CHANGED" if base is not None else "NEW_RULE",
                "condition_type": cond,
                "ingredient": ing,
                "old_value": ov,
                "old_unit": ou,
                "new_value": nv,
                "new_unit": nu,
            },
            quote,
            (dim, new_c),
        )
    return None


def mk(change: int, f: dict, quote: str) -> dict:
    return {
        "change": change,
        "applies_to": "",
        "effective_from": "",
        "summary_ko": "",
        **f,
        "quote": quote,
    }


def inject(kind: str, f: dict, quote: str, s: dict):
    f = dict(f)
    if kind in ("magnitude_x10", "magnitude_div10"):
        if not f["new_value"]:
            return None
        v = float(f["new_value"]) * (10 if kind == "magnitude_x10" else 0.1)
        f["new_value"] = str(num(round(v, 6)))
    elif kind == "unit_mass":
        if f["new_unit"].lower() not in ("mg", "g"):
            return None
        f["new_unit"] = "g" if f["new_unit"].lower() == "mg" else "mg"
    elif kind == "unit_ratio":
        if f["new_unit"] not in ("%", "mg/g"):
            return None
        f["new_unit"] = "mg/g" if f["new_unit"] == "%" else "%"
    elif kind == "unit_period":
        if f["condition_type"] != "days_supply_limit":
            return None
        u = f["new_unit"].lower()
        f["new_unit"] = "days" if u.startswith("month") or u in ("か月", "ヶ月") else "months"
    elif kind == "wrong_ingredient":
        f["ingredient"] = next(i for i in OTHER_INGREDIENTS if i != f["ingredient"])
    elif kind == "forged_quote":
        fake = f"{f['ingredient'].capitalize()}: a total of {f['new_value']} {f['new_unit']} may be carried in without any procedure."
        if squash(fake) in squash(s["new_doc"]):
            return None
        quote = fake
    elif kind == "nearby_quote":
        old = {squash(l) for l in s["old_doc"].splitlines()}
        same = [
            l.strip()
            for l in s["new_doc"].splitlines()
            if len(squash(l)) >= 8
            and squash(l) in old
            and squash(l) not in {squash(q) for q in changed_lines(s)}
        ]
        if not same:
            return None
        quote = same[0]
    return f, quote


def condition_finding(s: dict):
    """조건이 갈린 변경에서 한쪽 값만 단정한 finding(오류 7). 이전 값은 기준 정책 규칙에서, 새 값은 바뀐 줄에서 기계적으로."""
    lines = changed_lines(s)
    if not lines:
        return None
    line = lines[0]
    for path, rule in s["base_policy"]["files"].items():
        if not (isinstance(rule, dict) and "target" in rule):
            continue
        t = rule["target"]
        ings = [i.lower() for i in (t.get("ingredients") or [])]
        p = rule["parameters"]
        if not any(i in line.lower() for i in ings) or "maximum" not in p:
            continue
        old = ("mass", float(p["maximum"]))
        vals = sorted(v for d, v in unit_values(line) if d == "mass" and v != old[1])
        if not vals:
            return None
        return {
            "kind": "VALUE_CHANGED",
            "condition_type": rule["ruleType"],
            "ingredient": ings[0],
            "old_value": str(num(p["maximum"])),
            "old_unit": p.get("unit", "mg"),
            "new_value": str(num(vals[0])),
            "new_unit": "mg",
        }, line
    return None


def sig(result) -> list:
    out = []
    for c in result.changes:
        rule = c.get("rule") or {}
        out.append(
            (
                c["op"],
                c.get("rule_id") or rule.get("rule_id"),
                c.get("field"),
                str(c.get("new", rule.get("value"))),
                str(c.get("new") if c.get("field") == "unit" else rule.get("unit")),
            )
        )
    return sorted(out)


def prepare(s: dict, tmp: Path, stack: ExitStack):
    root, _ = _repo(tmp, s)
    if s["archive"]:
        a = s["archive"]
        source = default_directory().resolve(a["source"]).collection
        old_b, new_b = _page(a["old"]), _page(a["new"])
    else:
        rec = default_directory().resolve(SYNTH_SOURCE).collection
        source = Source(
            id=rec.id, country=rec.country, url=rec.url, kind="html", selectors=("body",)
        )
        old_b, new_b = _html(s["old_doc"]), _html(s["new_doc"])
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
        emit=lambda x, m: None,
        delay=0,
    )
    checked_at, outcomes = pipeline_run([source], nc, store, delay=0)
    ruleset = load_rules(policy_root)
    comparison = compare(outcomes, {source.id: source}, ruleset, checked_at)
    outcome = outcomes[0]
    return (
        source,
        outcome.fetched_url or source.url,
        build_items(outcome, comparison),
        ruleset,
        checked_at,
    )


def run_case(prep, items_n: int, finding: dict, quote: str, s: dict):
    source, url, items, ruleset, checked_at = prep
    # 바뀐 줄(정답 인용문)이 있는 구간 번호
    target = next(
        (
            it.number
            for it in items
            if any(squash(quote) in squash(l) or squash(l) in squash(quote) for l in it.added)
        ),
        items[0].number,
    )
    ans = LlmAnswer(
        data={"items": [mk(target, finding, quote)]}, model="inject", served_by="inject"
    )
    res = apply_answer(source, url, items, ans, ruleset, checked_at)
    reasons = [
        n.get("reason")
        for n in res.needs_review
        if n.get("llm", {}).get("quote") == quote and n.get("part") == target
    ] or [n.get("reason") for n in res.needs_review][:1]
    return {
        "changes": sig(res),
        "n_review": len(res.needs_review),
        "review_reasons": reasons,
        "dismissed": len(res.dismissed),
    }


def main() -> int:
    out_dir, version = Path(sys.argv[1]), sys.argv[2]
    scn = {}
    for d in ("scenarios", "scenarios_heldout"):
        for p in sorted((HERE / d).glob("*.json")):
            x = json.loads(p.read_text(encoding="utf-8"))
            scn[x["id"]] = x
    rows, skipped = [], []
    log = open(out_dir / f"inject-{version}.log", "w", encoding="utf-8", buffering=1)
    log.write(f"checker 경로: {checker.__file__}\n")
    for sid, s in scn.items():
        want_data = s["expected"]["action"] == "auto_update"
        cond = sid in CONDITION_SCENARIOS
        if not (want_data or cond):
            continue
        cases = []  # (오류 종류, finding, quote)
        if want_data:
            tf = truth_finding(s)
            if tf is None:
                skipped.append(
                    {
                        "id": sid,
                        "reason": "값 변경·신규 규칙 finding을 정답에서 만들 수 없음(삭제·처분만 변경 등)",
                    }
                )
                continue
            f, quote, _ = tf
            cases.append(("clean", f, quote))
            for e in ERRORS[:-1]:
                r = inject(e, f, quote, s)
                if r:
                    cases.append((e, *r))
        else:
            cf = condition_finding(s)
            if cf is None:
                skipped.append({"id": sid, "reason": "조건 버림 finding을 만들 수 없음"})
                continue
            cases.append(("condition_drop", *cf))
        with tempfile.TemporaryDirectory() as t, ExitStack() as stack:
            try:
                prep = prepare(s, Path(t), stack)
                for kind, f, q in cases:
                    r = run_case(prep, len(prep[2]), f, q, s)
                    rows.append({"id": sid, "kind": kind, "finding": f, "quote": q, **r})
            except Exception as exc:  # noqa: BLE001
                skipped.append({"id": sid, "reason": f"{type(exc).__name__}: {exc}"[:200]})
        log.write(f"{sid} {len(cases)}건\n")
    (out_dir / f"inject-{version}.json").write_text(
        json.dumps(
            {"checker": checker.__file__, "rows": rows, "skipped": skipped},
            ensure_ascii=False,
            indent=1,
            default=str,
        ),
        encoding="utf-8",
    )
    print(len(rows), len(skipped))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
