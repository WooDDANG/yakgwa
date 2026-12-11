"""변경 탐지·추출 정확도 평가.

    uv run python -m evaluation.run --model nemotron   # 모든 묶음을 새로 부른다
    uv run python -m evaluation.run --model muse-ember
    uv run python -m evaluation.run --model nemotron-nvidia   # 같은 Nemotron을 NVIDIA에서 직접
    uv run python -m evaluation.run --model nemotron --offline   # 저장된 답만으로 다시 채점
    uv run python -m evaluation.run --model nemotron --fallback muse-ember --offline   # 점검기 구성

- 정답표: evaluation/cases.toml (바뀐 구간마다 RULE·NOISE·EITHER)
- 보관본: evaluation/pages/*.html.gz, tests/fixtures/pages/*.html
- 모델 답: <모델>/<사례>-<묶음><나눈 자리>.json. 모델을 부른 실행은 answers/runs/<실행 시각>/ 아래에
  새로 쓰고, 이미 있는 answers/<모델>/은 건드리지 않는다. --offline은 저장된 답만 읽는다(요청 0회,
  다른 폴더는 --answers). 답이 잘린 호출도 {"cut_off": true}로 남긴다. 점검기처럼 그 묶음을
  반으로 나눠(B-1 → B-1a·B-1b) 다시 부르고, 다시 채점할 때도 같은 자리에서 나눈다.
- 결과: evaluation/results/<모델>-<실행 시각>.json, .md (실행마다 새 파일, 기존 결과는 안 바뀐다).
  totals.mode(live/offline)와 totals.cached(캐시에서 온 답 수, 응답 캐시를 안 쓰므로 0)가 남는다.
점검기와 같은 API별 하루 요청 수(data/snapshots/_llm/usage*.json)와 한도를 쓴다. 모델을 부를
때는 예비 모델로 넘어가지 않는다(답을 낸 모델을 분명히 하려고). 점검기 구성(주 모델이 답하지
못한 묶음은 예비 모델)은 --fallback으로 저장된 답을 합쳐 계산한다.
"""

from __future__ import annotations

import argparse
import gzip
import json
import time
import tomllib
from collections import Counter
from contextlib import nullcontext
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

import httpx

from checker.fetch import USER_AGENT
from checker.normalize import squash
from checker.pipeline import analyze
from checker.source_directory import default_directory
from checker.triage import (
    MAX_CHANGES_PER_CALL,
    RESPONSE_SCHEMA,
    SCHEMA_NAME,
    apply_answer,
    ask_in_halves,
    build_items,
    build_messages,
    prompt_too_long,
)
from llm.client import (
    ERNIE,
    MUSE_EMBER,
    NEMOTRON,
    NEMOTRON_NVIDIA,
    BudgetExhausted,
    LlmAnswer,
    LlmClient,
    LlmCutOff,
    LlmError,
    LlmSettings,
    build_llm_client,
)

AI = Path(__file__).resolve().parents[1]
HERE = AI / "evaluation"
ANSWERS = HERE / "answers"
PAGE_DIRS = (HERE / "pages", AI / "tests" / "fixtures" / "pages")
LLM_STATE = AI.parent / "data" / "snapshots" / "_llm"
MODELS = {
    "nemotron": NEMOTRON,
    "muse-ember": MUSE_EMBER,
    "ernie": ERNIE,  # 저장된 답을 다시 채점할 때만(무료 제공이 끝났다)
    "nemotron-nvidia": NEMOTRON_NVIDIA,
}


def read_page(name: str) -> bytes:
    for folder in PAGE_DIRS:
        if (folder / f"{name}.html.gz").exists():
            return gzip.decompress((folder / f"{name}.html.gz").read_bytes())
        if (folder / f"{name}.html").exists():
            return (folder / f"{name}.html").read_bytes()
    raise FileNotFoundError(name)


def part_text(item) -> str:
    return squash("\n".join(item.removed + item.added))


def label_parts(case: dict, items) -> dict[int, dict]:
    """정답표의 match로 구간마다 정답을 붙인다. match는 정확히 한 구간에 맞아야 한다."""
    labels = {item.number: {"label": case.get("default", "NOISE")} for item in items}
    for part in case.get("part", []):
        key = squash(part["match"])
        hits = [
            item
            for item in items
            if (part_text(item) == key if part.get("exact") else key in part_text(item))
        ]
        if len(hits) != 1:
            raise SystemExit(
                f"정답표 오류 {case['id']}: {part['match']!r}가 {len(hits)}구간에 맞는다"
            )
        labels[hits[0].number] = part
    return labels


def load_answer(saved: dict) -> LlmAnswer:
    return LlmAnswer(
        saved["data"],
        saved["model"],
        saved["served_by"],
        saved.get("prompt_tokens", 0),
        saved.get("completion_tokens", 0),
        saved.get("reasoning_tokens", 0),
    )


COUNTERS = ("requests", "prompt_tokens", "completion_tokens", "reasoning_tokens")


class Answers:
    """묶음마다 저장된 답을 읽고, 없으면 모델을 불러 저장한다(ask_in_halves에 넘기는 ask).

    파일은 <사례>-<묶음><나눈 자리>.json이다(B-1, 반으로 나누면 B-1a·B-1b). 답이 잘린 호출은
    {"cut_off": true}로 남기고, 다시 읽을 때 LlmCutOff로 되살려 같은 자리에서 나눈다. fallback이
    있으면(--offline) 점검기처럼 주 모델이 답하지 못한 묶음에 예비 모델의 답을 쓰고, 둘 다 답이
    없는데 그중 잘린 답이 있으면 나눈다.
    """

    def __init__(
        self,
        model: str,
        client: LlmClient | None,
        fallback: str | None = None,
        folder: Path | None = None,
        offline: bool | None = None,
    ) -> None:
        self.model = model
        # 모델을 부르는 실행은 저장된 답을 읽지 않는다(항상 새로 측정). 읽는 것은 --offline뿐이다.
        self.offline = client is None if offline is None else offline
        self.client = client
        self.fallback = fallback
        self.folder = folder or ANSWERS
        self.calls: list[dict] = []  # 저장한 호출 기록(답 제외): 요청·토큰·시간 합계용
        self.notes: list[str] = []
        self.no_call = "저장된 답이 없음" if client is None else None

    def read(self, model: str, name: str) -> dict | None:
        path = self.folder / model / f"{name}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def __call__(self, case_id: str, source, number: int, batch, label: str) -> LlmAnswer:
        name = f"{case_id}-{number}{label}"
        cut_off = False
        for model in (self.model, self.fallback) if self.offline else ():
            saved = self.read(model, name) if model else None
            if saved is None:
                continue
            self.calls.append({k: v for k, v in saved.items() if k != "data"})
            if saved.get("cut_off"):
                cut_off = True
                continue
            if model != self.model:
                self.notes.append(f"{name}: {model}의 답을 씀")
            return load_answer(saved)
        if cut_off:
            raise LlmCutOff(f"{name}: 저장된 답이 잘렸다")
        if self.client is None:
            raise LlmError(self.no_call or "저장된 답이 없음")
        messages = build_messages(source, source.url, batch, [])
        return self.ask(name, case_id, number, label, messages)

    def ask(self, name: str, case_id: str, number: int, label: str, messages) -> LlmAnswer:
        usage = self.client.usage
        before = {key: getattr(usage, key) for key in COUNTERS}
        started = time.monotonic()
        record = {"case": case_id, "chunk": number, "piece": label, "model": MODELS[self.model].id}
        try:
            answer = self.client.complete_json(messages, SCHEMA_NAME, RESPONSE_SCHEMA)
        except LlmCutOff as exc:
            spent = {key: getattr(usage, key) - before[key] for key in COUNTERS}
            self.save(name, {**spent, **record, "cut_off": True, "error": str(exc)}, started)
            print(
                f"  묶음 {number}{label}: 답이 잘림({self.calls[-1]['seconds']}초, "
                f"출력 {spent['completion_tokens']}토큰)",
                flush=True,
            )
            raise
        except BudgetExhausted as exc:
            self.client, self.no_call = None, str(exc)
            raise
        except LlmError as exc:
            print(f"  묶음 {number}{label}: 실패 {exc}", flush=True)
            raise
        record = {
            "requests": usage.requests - before["requests"],  # 다시 시도한 요청 포함
            **record,
            "served_by": answer.served_by,
            "prompt_tokens": answer.prompt_tokens,
            "completion_tokens": answer.completion_tokens,
            "reasoning_tokens": answer.reasoning_tokens,
            "from_cache": answer.cached,
        }
        self.save(name, record, started, answer.data)
        print(
            f"  묶음 {number}{label}: {self.calls[-1]['seconds']}초, "
            f"토큰 {answer.prompt_tokens}+{answer.completion_tokens}",
            flush=True,
        )
        return answer

    def save(self, name: str, record: dict, started: float, data: dict | None = None) -> None:
        record = {
            **record,
            "seconds": round(time.monotonic() - started, 1),
            "recorded_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        self.calls.append(record)
        if data is not None:
            record = {**record, "data": data}
        path = self.folder / self.model / f"{name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def decide(result, chunk) -> dict[int, dict]:
    """구간마다 시스템의 결정: FLAG(사람에게 감) 또는 DISMISS(넘김)와 모델이 뽑은 값."""
    parts = {item.number: {"decision": None, "llm": []} for item in chunk}
    for entry in result.changes + result.needs_review:
        if entry.get("part") in parts:
            parts[entry["part"]]["decision"] = "FLAG"
            if "llm" in entry:
                parts[entry["part"]]["llm"].append({**entry["llm"], "reason": entry.get("reason")})
    for entry in result.dismissed:
        part = parts[entry["part"]]
        part["decision"] = part["decision"] or "DISMISS"
        part["llm"].append({**entry["llm"], "reason": "DISMISSED"})
    return parts


def extraction(expected: dict, found: list[dict]) -> dict:
    """정답표에 적힌 값만 본다. 모델이 한 구간에 여러 답을 냈으면 하나라도 맞으면 맞다."""
    checks = {}
    if "kinds" in expected:
        checks["kind"] = any(f["kind"] in expected["kinds"] for f in found)
    if "conditions" in expected:
        checks["condition"] = any(f["condition_type"] in expected["conditions"] for f in found)
    if "value" in expected:
        checks["value"] = any(
            f["new_value"] == expected["value"] and f["unit"] == expected["unit"] for f in found
        )
    if "effective_from" in expected:
        checks["effective_from"] = any(
            f["effective_from"] == expected["effective_from"] for f in found
        )
    return checks


def run(args, answers_folder: Path | None = None) -> dict:
    cases = tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]
    if args.cases:
        cases = [c for c in cases if c["id"] in args.cases]
    directory = default_directory()
    choice = MODELS[args.model]
    limit = choice.api.daily_limit if args.daily_limit is None else args.daily_limit
    settings = LlmSettings.from_repo(
        AI.parent,
        enabled=not args.offline,
        api=choice.api.name,
        daily_limits={choice.api.name: limit},
        models=(choice,),
    )
    rows = []
    with httpx.Client(headers={"User-Agent": USER_AGENT}) as http:
        client, reason = build_llm_client(settings, LLM_STATE, http)
        with client or nullcontext():
            answers = Answers(
                args.model, client, args.fallback, folder=answers_folder, offline=args.offline
            )
            if client is None and not args.offline:
                answers.no_call = reason
            for case in cases:
                # cases.toml은 예전 점검기 출처 ID로 적은 기록이라 지금 BE 출처 ID로 옮긴다
                source = directory.resolve(case["source"]).collection
                old = analyze(source, read_page(case["old"]), None)
                outcome = analyze(source, read_page(case["new"]), old.lines, "", old.rows)
                items = build_items(outcome, None)
                labels = label_parts(case, items)
                print(f"{case['id']}: {outcome.status}, 바뀐 구간 {len(items)}곳", flush=True)
                too_long = partial(prompt_too_long, source, source.url, [])
                for start in range(0, len(items), MAX_CHANGES_PER_CALL):
                    chunk = items[start : start + MAX_CHANGES_PER_CALL]
                    number = start // MAX_CHANGES_PER_CALL + 1
                    # 점검기와 같이: 답이 잘리면 반으로 나눠 다시 부른다
                    pieces = ask_in_halves(
                        chunk, partial(answers, case["id"], source, number), too_long
                    )
                    for piece in pieces:
                        decided = {}
                        if piece.answer is not None:
                            result = apply_answer(source, source.url, piece.items, piece.answer)
                            decided = decide(result, piece.items)
                        else:
                            name = f"{case['id']}-{number}{piece.label}"
                            answers.notes.append(f"{name}: 채점하지 못함({piece.error})")
                        for item in piece.items:
                            label = labels[item.number]
                            part = decided.get(item.number, {"decision": "NOT_RUN", "llm": []})
                            if part["decision"] is None:
                                part["decision"] = "FLAG"  # 모델이 분류하지 않으면 사람에게 간다
                            rows.append(
                                {
                                    "case": case["id"],
                                    "part": item.number,
                                    "label": label["label"],
                                    "why": label.get("why", ""),
                                    "decision": part["decision"],
                                    "extraction": extraction(label, part["llm"])
                                    if label["label"] == "RULE" and part["llm"]
                                    else {},
                                    "llm": part["llm"],
                                    "text": (item.added or item.removed)[0][:120],
                                }
                            )
    model = choice.id + (f" (없으면 {MODELS[args.fallback].id})" if args.fallback else "")
    return {
        "model": model,
        "offline": args.offline,
        "rows": rows,
        "calls": answers.calls,
        "notes": answers.notes,
    }


def score(run_result: dict) -> dict:
    rows = [r for r in run_result["rows"] if r["decision"] != "NOT_RUN"]
    by = Counter((r["label"], r["decision"]) for r in rows)
    rule, noise = (
        by["RULE", "FLAG"] + by["RULE", "DISMISS"],
        by["NOISE", "FLAG"] + by["NOISE", "DISMISS"],
    )
    extraction_checks = Counter()
    for r in rows:
        for name, ok in r["extraction"].items():
            extraction_checks[(name, ok)] += 1
    calls = [c for c in run_result["calls"] if not c.get("from_cache")]
    return {
        "parts_scored": len(rows),
        "parts_not_run": len(run_result["rows"]) - len(rows),
        "rule_parts": rule,
        "rule_flagged": by["RULE", "FLAG"],
        "rule_missed": by["RULE", "DISMISS"],
        "noise_parts": noise,
        "noise_dismissed": by["NOISE", "DISMISS"],
        "noise_flagged": by["NOISE", "FLAG"],
        "either_flagged": by["EITHER", "FLAG"],
        "either_dismissed": by["EITHER", "DISMISS"],
        "review_load": round(sum(r["decision"] == "FLAG" for r in rows) / len(rows), 3)
        if rows
        else None,
        "extraction": {
            name: f"{extraction_checks[name, True]}/"
            f"{extraction_checks[name, True] + extraction_checks[name, False]}"
            for name in sorted({n for n, _ in extraction_checks})
        },
        "mode": "offline" if run_result.get("offline") else "live",
        "cached": sum(bool(c.get("from_cache")) for c in run_result["calls"]),
        "requests": len(calls),  # 답을 받았거나 답이 잘린 호출(재시도는 기록마다 requests에)
        "cut_off": sum(bool(c.get("cut_off")) for c in calls),
        "prompt_tokens": sum(c["prompt_tokens"] for c in calls),
        "completion_tokens": sum(c["completion_tokens"] for c in calls),
        "seconds": round(sum(c["seconds"] for c in calls), 1),
    }


def markdown(run_result: dict, totals: dict) -> str:
    t = totals
    how = "저장된 답으로 다시 채점" if t["mode"] == "offline" else "모두 새 호출"
    lines = [
        f"# 변경 탐지 평가: `{run_result['model']}`",
        "",
        f"채점한 구간 {t['parts_scored']}곳(실행하지 못한 구간 {t['parts_not_run']}곳). "
        f"요청 {t['requests']}회"
        + (f"(답이 잘린 요청 {t['cut_off']}회 포함)" if t.get("cut_off") else "")
        + f", 캐시에서 온 답 {t['cached']}회({how})"
        + f", 토큰 {t['prompt_tokens']}+{t['completion_tokens']}, {t['seconds']}초.",
        "",
        "| 지표 | 값 |",
        "| :-- | :-- |",
        f"| 규정 변경(RULE) 중 사람에게 간 것 | {t['rule_flagged']}/{t['rule_parts']} |",
        f"| 규정 변경을 넘겨 버린 것(위험) | {t['rule_missed']} |",
        f"| 잡음(NOISE) 중 넘긴 것 | {t['noise_dismissed']}/{t['noise_parts']} |",
        f"| 잡음인데 사람에게 간 것 | {t['noise_flagged']} |",
        f"| 판단이 갈리는 구간(EITHER): 사람에게 / 넘김 "
        f"| {t['either_flagged']} / {t['either_dismissed']} |",
        f"| 사람이 볼 구간 비율(코드만 쓰면 1.0) | {t['review_load']} |",
        f"| 추출: {', '.join(t['extraction'])} | {', '.join(t['extraction'].values())} |",
        "",
        "| 사례 | 구간 | 정답 | 결정 | 모델 답(종류 · 조건 · 값) | 원문 |",
        "| :-- | --: | :-- | :-- | :-- | :-- |",
    ]
    for r in run_result["rows"]:
        answers = "; ".join(
            " · ".join(
                x
                for x in (
                    f["kind"],
                    f["condition_type"] if f["condition_type"] != "NONE" else "",
                    f"{f['new_value']} {f['unit']}".strip(),
                    f["effective_from"],
                )
                if x
            )
            for f in r["llm"]
        )
        if r["label"] == "EITHER" or r["decision"] == "NOT_RUN":
            mark = ""
        else:
            mark = " ✗" if (r["label"] == "RULE") == (r["decision"] == "DISMISS") else " ✓"
        text = r["text"].replace("|", "/")
        cells = [r["case"], str(r["part"]), r["label"], r["decision"] + mark, answers, text]
        lines.append("| " + " | ".join(cells) + " |")
    if run_result["notes"]:
        lines += ["", "실행 메모:", *[f"- {note}" for note in run_result["notes"]]]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="변경 탐지·추출 정확도 평가")
    parser.add_argument("--model", choices=sorted(MODELS), default="nemotron")
    parser.add_argument(
        "--offline", action="store_true", help="모델을 부르지 않고 저장된 답만 채점"
    )
    parser.add_argument(
        "--answers",
        type=Path,
        default=ANSWERS,
        help="--offline이 읽을 저장된 답 폴더(기본 evaluation/answers)",
    )
    parser.add_argument("--cases", nargs="*", help="이 사례만(예: A DE)")
    parser.add_argument(
        "--daily-limit", type=int, help="하루 요청 한도(기본: OpenRouter 40회, NVIDIA 300회)"
    )
    parser.add_argument(
        "--fallback",
        choices=sorted(MODELS),
        help="--offline과 함께: 주 모델의 답이 없는 묶음은 이 모델의 저장된 답을 쓴다",
    )
    args = parser.parse_args()
    if args.fallback and not args.offline:
        parser.error("--fallback은 --offline과 함께 쓴다")
    if args.answers != ANSWERS and not args.offline:
        parser.error("--answers는 --offline과 함께 쓴다")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    # 모델을 부르면 답도 이 실행의 새 폴더에 써서 이미 있는 답을 덮어쓰지 않는다
    folder = args.answers if args.offline else ANSWERS / "runs" / stamp
    result = run(args, folder)
    totals = score(result)
    out = HERE / "results"
    out.mkdir(exist_ok=True)
    name = args.model + (f"+{args.fallback}" if args.fallback else "") + f"-{stamp}"
    (out / f"{name}.json").write_text(
        json.dumps({"totals": totals, **result}, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    (out / f"{name}.md").write_text(markdown(result, totals), encoding="utf-8")
    print(json.dumps(totals, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
