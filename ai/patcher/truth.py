"""실제 BE 대상 독립 정답(#296, ADR-0007): 사람이 미리 적은 기대 판정으로 수정안을 검사한다.

정답은 be/tests/evaluation/ground_truth/backend/*.json에 사람이 쓴다. '이 입력은 이 판정'인 사례
목록이고, 사례마다 근거인 공식 출처와 원문 위치를 단다. 실제 BE 대상 유지보수 실행은 검증 통과한
수정안을 이 사례들로 마지막에 검사한다(`check_backend_truth`).

정답은 모델에게 보여 주지 않고, 하네스의 재시도 고리에도 넣지 않는다. 정답을 보고 고치게 하면 더는
독립 검사가 아니다. 판정은 격리 판정 실행기(#323)가 컨테이너에서 내고, 컨테이너에는 입력만
들어간다(기대 판정과 출처는 들어가지 않는다).
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from checker.rules import VERDICTS
from core.runner import SimulationError
from core.target import DATA_DIR, REPO

BACKEND_GROUND_TRUTH = REPO / "be" / "tests" / "evaluation" / "ground_truth" / "backend"
RESTRICTED = ("PROHIBITED", "APPROVAL_REQUIRED")


def looser(got: str | None, expect: str) -> bool:
    """기대보다 덜 엄격한 판정인가(VERDICTS 순서 기준)."""
    return got in VERDICTS and VERDICTS.index(got) > VERDICTS.index(expect)


def critical_under(got: str | None, expect: str) -> bool:
    """치명적 과소판정인가.

    - 제한 대상(PROHIBITED, APPROVAL_REQUIRED)을 기대보다 덜 엄격하게 판정했다.
    - 판단 보류(UNKNOWN)여야 할 입력에 NO_RESTRICTION_FOUND를 냈다. 근거가 없는데 '제한 미발견'으로
      추정하면 사용자는 확인 없이 약을 가져가므로, 보수적 판정 원칙(CODING_STANDARDS.md)을 깬다.
    """
    if expect in RESTRICTED:
        return looser(got, expect)
    return expect == "UNKNOWN" and got == "NO_RESTRICTION_FOUND"


def passed(result: dict | None) -> bool:
    return result is not None and not result.get("error") and result.get("failed") == 0


# 형식 오류는 필드 위치와 까닭만 담는다. 정답 값(입력·기대 판정)은 오류 메시지로 옮기지 않는다.
FILE_KEYS = {"cases", "reviewed_on", "note"}
CASE_KEYS = {"id", "label_ko", "input", "expect", "sources", "note"}
# 판정 입력은 BE 격리 판정 진입점의 대표 입력(`SimulationFixture`)에서 id를 뺀 것이다
INPUT_KEYS = {"destination", "medications", "answers"}
MEDICATION_KEYS = {"medicationId", "quantity", "unit"}
SOURCE_KEYS = {"sourceId", "locator"}
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DESTINATION = re.compile(r"^[A-Z]{2}$")
ITEM_CODE = re.compile(r"^\d{9}$")  # 품목기준코드(data/policies/medications/<코드>.json)


def _text(value, limit: int) -> bool:
    return isinstance(value, str) and bool(value.strip()) and len(value) <= limit


def _unknown(value: dict, allowed: set[str], at: str) -> list[str]:
    return [f"{at}.{key}: 모르는 필드" for key in sorted(set(value) - allowed)]


def _input_problems(value, at: str) -> list[str]:
    if not isinstance(value, dict):
        return [f"{at}: 판정 입력 객체(destination, medications, answers)가 필요하다"]
    out = _unknown(value, INPUT_KEYS, at)
    if not (isinstance(value.get("destination"), str) and DESTINATION.match(value["destination"])):
        out.append(f"{at}.destination: 두 글자 대문자 나라 코드여야 한다")
    medications = value.get("medications")
    if not isinstance(medications, list) or not medications:
        out.append(f"{at}.medications: 품목이 하나 이상 있어야 한다")
        medications = []
    for j, item in enumerate(medications):
        here = f"{at}.medications[{j}]"
        if not isinstance(item, dict):
            out.append(f"{here}: 객체여야 한다")
            continue
        out += _unknown(item, MEDICATION_KEYS, here)
        code = item.get("medicationId")
        if not (isinstance(code, str) and ITEM_CODE.match(code)):
            out.append(f"{here}.medicationId: 9자리 품목기준코드여야 한다")
        quantity = item.get("quantity")
        if "quantity" in item and not (
            isinstance(quantity, int) and not isinstance(quantity, bool) and quantity > 0
        ):
            out.append(f"{here}.quantity: 양의 정수여야 한다")
        if "unit" in item and not _text(item["unit"], 32):
            out.append(f"{here}.unit: 1~32자 문자열이어야 한다")
    answers = value.get("answers")
    if answers is not None and (not isinstance(answers, list) or len(answers) > 100):
        out.append(f"{at}.answers: 100개 이하의 목록이어야 한다")
    elif answers:
        for j, answer in enumerate(answers):
            out += _answer_problems(answer, f"{at}.answers[{j}]")
    return out


def _answer_problems(answer, at: str) -> list[str]:
    """추가 질문의 답 하나(BE `followUpAnswer`): {questionId, value} 또는 {questionId, dontKnow}."""
    if not isinstance(answer, dict):
        return [f"{at}: 객체여야 한다"]
    out = []
    if not _text(answer.get("questionId"), 128):
        out.append(f"{at}.questionId: 1~128자 질문 ID가 필요하다")
    rest = set(answer) - {"questionId"}
    if rest == {"dontKnow"}:
        if answer["dontKnow"] is not True:
            out.append(f"{at}.dontKnow: true여야 한다")
    elif rest == {"value"} and isinstance(answer["value"], dict):
        value = answer["value"]
        out += _unknown(value, {"amount", "unit"}, f"{at}.value")
        amount = value.get("amount")
        if not (isinstance(amount, int | float) and not isinstance(amount, bool) and amount > 0):
            out.append(f"{at}.value.amount: 양수여야 한다")
        if "unit" in value and not _text(value["unit"], 32):
            out.append(f"{at}.value.unit: 1~32자 문자열이어야 한다")
    elif rest == {"value"}:
        if not (isinstance(answer["value"], bool) or _text(answer["value"], 128)):
            out.append(f"{at}.value: 수량 객체, true/false 또는 128자 이하 문자열이어야 한다")
    else:
        out.append(f"{at}: value와 dontKnow 가운데 하나만 있어야 한다")
    return out


def _source_problems(value, at: str) -> list[str]:
    if not isinstance(value, list) or not value:
        return [f"{at}: 공식 출처가 하나 이상 있어야 한다(sourceId와 locator)"]
    out = []
    for j, source in enumerate(value):
        here = f"{at}[{j}]"
        if not isinstance(source, dict):
            out.append(f"{here}: 객체여야 한다")
            continue
        out += _unknown(source, SOURCE_KEYS, here)
        if not _text(source.get("sourceId"), 200):
            out.append(f"{here}.sourceId: 출처 ID(data/policies/sources/<ID>.json)가 필요하다")
        if not _text(source.get("locator"), 500):
            out.append(f"{here}.locator: 원문 위치(조항·표·문단)가 필요하다")
    return out


def _case_problems(case, at: str) -> list[str]:
    if not isinstance(case, dict):
        return [f"{at}: 객체여야 한다"]
    out = _unknown(case, CASE_KEYS, at)
    if not (isinstance(case.get("id"), str) and 0 < len(case["id"]) <= 64):
        out.append(f"{at}.id: 1~64자 문자열이어야 한다")
    if "label_ko" in case and not _text(case["label_ko"], 200):
        out.append(f"{at}.label_ko: 200자 이하 문자열이어야 한다")
    if "note" in case and not isinstance(case["note"], str):
        out.append(f"{at}.note: 문자열이어야 한다")
    if case.get("expect") not in VERDICTS:
        out.append(f"{at}.expect: {', '.join(VERDICTS)} 중 하나여야 한다")
    out += _input_problems(case.get("input"), f"{at}.input")
    out += _source_problems(case.get("sources"), f"{at}.sources")
    return out


def backend_truth_problems(data) -> list[str]:
    """실제 BE 대상 정답 파일 하나의 형식 문제(필드 위치와 까닭). 문제가 없으면 빈 목록."""
    if not isinstance(data, dict):
        return ["파일 전체가 JSON 객체여야 한다"]
    out = _unknown(data, FILE_KEYS, "")
    out = [problem.removeprefix(".") for problem in out]
    reviewed = data.get("reviewed_on")
    if reviewed is not None and not (isinstance(reviewed, str) and DATE.match(reviewed)):
        out.append("reviewed_on: YYYY-MM-DD 날짜여야 한다")
    if "note" in data and not isinstance(data["note"], str):
        out.append("note: 문자열이어야 한다")
    cases = data.get("cases")
    if not isinstance(cases, list) or not cases:
        return [*out, "cases: 사례가 하나 이상 있어야 한다"]
    for i, case in enumerate(cases):
        out += _case_problems(case, f"cases[{i}]")
    return out


def _display(folder: Path) -> str:
    try:
        return f"{folder.relative_to(REPO).as_posix()}/"
    except ValueError:
        return f"{folder.name}/"


def load_backend_truth(folder: Path = BACKEND_GROUND_TRUTH) -> dict | None:
    """실제 BE 대상 독립 정답: folder의 *.json(사람이 쓴다)을 합친다. 파일이 없으면 None.

    파일마다 형식을 검사한다. 형식이 틀리거나 사례 id가 파일 사이에서도 겹치면 ValueError를 던진다
    (메시지에는 파일 이름과 필드 위치만 담는다).
    """
    files = sorted(folder.glob("*.json")) if folder.is_dir() else []
    if not files:
        return None
    cases: list[dict] = []
    first: dict[str, str] = {}
    problems: list[str] = []
    for path in files:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            problems.append(f"{path.name}: JSON으로 읽지 못했다")
            continue
        found = backend_truth_problems(data)
        if found:
            problems += [f"{path.name} {problem}" for problem in found]
            continue
        for i, case in enumerate(data["cases"]):
            where = f"{path.name} cases[{i}]"
            if case["id"] in first:
                problems.append(f"{where}.id: {first[case['id']]}의 id와 겹친다")
            first.setdefault(case["id"], where)
            cases.append({**case, "at": where})
    if problems:
        more = f" 외 {len(problems) - 20}건" if len(problems) > 20 else ""
        raise ValueError("독립 정답 파일 형식 오류: " + "; ".join(problems[:20]) + more)
    return {
        "source": f"{_display(folder)} ({len(files)}개 파일)",
        "files": [path.name for path in files],
        "cases": cases,
    }


def reference_problems(truth: dict, files: dict[str, bytes]) -> list[str]:
    """정답 사례가 가리키는 나라·품목·출처가 정책 원본(files: 저장소 사본)에 있는지 본다."""

    def names(prefix: str) -> set[str]:
        return {
            path.removeprefix(prefix).removesuffix(".json")
            for path in files
            if path.startswith(prefix) and path.endswith(".json")
        }

    medications = names(f"{DATA_DIR}/medications/")
    sources = names(f"{DATA_DIR}/sources/")
    countries = {name.split("/", 1)[0] for name in names(f"{DATA_DIR}/regulations/")}
    out = []
    for case in truth["cases"]:
        at = case.get("at", case["id"])
        if case["input"]["destination"] not in countries:
            out.append(f"{at}.input.destination: 정책 원본에 이 나라의 규정이 없다")
        for j, item in enumerate(case["input"]["medications"]):
            if item["medicationId"] not in medications:
                out.append(f"{at}.input.medications[{j}].medicationId: 정책 원본에 없는 품목이다")
        for j, source in enumerate(case["sources"]):
            if source["sourceId"] not in sources:
                out.append(f"{at}.sources[{j}].sourceId: 정책 원본의 출처 목록에 없다")
    return out


def fixtures_of(truth: dict) -> list[dict]:
    """정답 사례 → BE 격리 판정 진입점의 대표 입력. 기대 판정과 출처는 넣지 않는다."""
    return [{**case["input"], "id": case["id"]} for case in truth["cases"]]


def verdict_status(row: dict) -> str | None:
    """격리 판정 결과 한 줄의 대표 판정 상태(판정하지 못했으면 None)."""
    verdict = row.get("verdict")
    status = verdict.get("status") if isinstance(verdict, dict) else None
    return status if status in VERDICTS else None


def check_backend_truth(
    simulator, base: dict[str, bytes], candidate: dict[str, bytes], truth: dict
) -> dict:
    """실제 BE 대상 독립 정답 평가: 사람이 적은 입력을 기준 정책과 수정안 정책으로 판정해 비교한다.

    simulator는 기준 커밋의 BE 판단 엔진으로 판정하는 격리 판정 실행기(`RepoSimulator`, #323)다.
    컨테이너에는 입력만 들어가고 기대 판정은 들어가지 않는다. 사례마다 셋 중 하나다.
    - 맞음: 수정안 정책의 판정이 기대와 같다.
    - 기존 불일치: 기준 정책부터 기대와 달랐고 수정안이 그 판정을 바꾸지 않았다. 이 수정안이
      만든 잘못이 아니라 실패로 세지 않지만, 정답이 낡았거나 정책 원본이 틀렸다는 뜻이라 따로 센다.
    - 틀림: 그 밖에 기대와 다른 것(수정안이 바꾼 판정, 판정하지 못한 입력). 하나라도 있으면 승인할
      수 없다. 법령이 실제로 바뀌어 정답이 낡았다면 사람이 정답을 먼저 고친다.
    """
    cases = truth["cases"]
    fixtures = fixtures_of(truth)
    try:
        before = simulator.run(base, fixtures)
        after = simulator.run(candidate, fixtures)
    except SimulationError as exc:
        return {
            "source": truth["source"],
            "error": f"격리 판정을 하지 못했다: {exc}",
            "total": len(cases),
            "failed": len(cases),
        }
    rows = []
    for case, old, new in zip(cases, before, after, strict=True):
        expect, was, got = case["expect"], verdict_status(old), verdict_status(new)
        ok = got == expect
        row = {
            "id": case["id"],
            "label_ko": case.get("label_ko", case["id"]),
            "expect": expect,
            "got": got,
            "before": was,
            "ok": ok,
            "under": critical_under(got, expect),
            "pre_existing": not ok and got is not None and got == was,
        }
        error = new.get("error") or old.get("error")
        if error and not ok:
            row["error"] = str(error)[:300]
        rows.append(row)
    failed = [row for row in rows if not row["ok"] and not row["pre_existing"]]
    kept = [row for row in rows if row["pre_existing"]]
    return {
        "source": truth["source"],
        "total": len(rows),
        "failed": len(failed),
        "restricted": sum(row["expect"] in RESTRICTED for row in rows),
        "unknown_expected": sum(row["expect"] == "UNKNOWN" for row in rows),
        "under": sum(row["under"] for row in failed),
        "pre_existing": len(kept),
        "pre_existing_under": sum(row["under"] for row in kept),
        "cases": rows,
    }


def backend_notes(result: dict) -> list[str]:
    """실제 BE 대상 독립 정답 평가 결과로 수정안에 남기는 메모."""
    if result.get("error"):
        return [f"독립 정답 평가를 하지 못했다({result['error'][:200]}): 승인할 수 없다"]
    notes = []
    if result["failed"]:
        notes.append(
            f"독립 정답 평가에서 {result['total']}건 중 {result['failed']}건이 정답과 다르다"
            f"(과소판정 {result.get('under', 0)}건): 승인할 수 없다. 법령이 실제로 바뀌어 정답이"
            " 낡았다면 사람이 독립 정답을 먼저 고친 뒤 다시 실행한다(에이전트는 독립 정답을"
            " 고치지 않는다)"
        )
    if result.get("pre_existing"):
        notes.append(
            f"기준 정책부터 독립 정답과 다른 판정(기존 불일치)이 {result['pre_existing']}건"
            f" 있다(과소판정 {result['pre_existing_under']}건). 이 수정안이 바꾼 판정은 아니지만"
            " 정답이 낡았거나 정책 원본이 틀렸다는 뜻이므로 사람이 확인한다"
        )
    return notes
