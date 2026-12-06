"""독립 정답 검사(계획서 6.5절 5단계): 사람이 미리 적은 기대 판정으로 수정안을 검사한다.

'반영 뒤 이 입력은 이 판정'이라는 목록이다.
정답은 모델에게 보여 주지 않고, 하네스의 재시도 고리에도 넣지 않는다. 정답을 보고 고치게 하면 더는
독립 검사가 아니다. 수정안의 검증이 끝난 뒤 따로 컨테이너에서 판정만 돌려 기대와 비교하고, 하나라도
틀리면 그 수정안은 승인할 수 없다. 시나리오의 정답은 독립 정답 평가 테스트 영역(ADR-0003)인 저장소
루트 be/tests/evaluation/ground_truth/<시나리오>.json에 있고, 실제 보고서의 수정안은 검토하는 사람이
기대 판정을 적어 `check`로 검사한다. 샌드박스는 판단 엔진의 허용 경로만 복사하므로 이 파일을
보지 못한다.
"""

from __future__ import annotations

import json
from pathlib import Path

from checker.rules import VERDICTS
from patcher.runner import DockerRunner
from patcher.target import REPO

GROUND_TRUTH = REPO / "be" / "tests" / "evaluation" / "ground_truth"
RESTRICTED = ("PROHIBITED", "APPROVAL_REQUIRED")


def load_truth(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    cases = data.get("cases") or []
    if not cases:
        raise ValueError(f"{path}: 정답 입력(cases)이 없다")
    ids = [case["id"] for case in cases]
    if len(set(ids)) != len(ids):
        raise ValueError(f"{path}: 입력 id가 겹친다")
    for case in cases:
        if case.get("expect") not in VERDICTS or "input" not in case:
            raise ValueError(f"{path}: {case.get('id')}에 input과 올바른 expect가 필요하다")
    return {**data, "source": path.name}


def truth_for(scenario_id: str) -> dict | None:
    path = GROUND_TRUTH / f"{scenario_id}.json"
    return load_truth(path) if path.exists() else None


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


def engine_files(files: dict[str, bytes]) -> dict[str, bytes]:
    """독립 평가에 넘길 파일: 판단 엔진과 정책 데이터만. 모델이 쓴 시험(be/tests/)은 넣지 않는다."""
    return {path: content for path, content in files.items() if not path.startswith("be/tests/")}


def check_truth(runner: DockerRunner, files: dict[str, bytes], truth: dict) -> dict:
    """files(수정안을 반영한 대상)로 정답 입력들의 판정을 내고 기대와 비교한다.

    일반 검증과 따로, 시험 파일을 뺀 엔진을 읽기 전용으로 띄워 판정만 낸다(runner.evaluate).
    """
    cases = [
        {"id": c["id"], "label_ko": c.get("label_ko", c["id"]), "input": c["input"]}
        for c in truth["cases"]
    ]
    result = runner.evaluate(engine_files(files), cases)
    if result.impact is None:
        error = result.error or result.feedback() or "판정을 내지 못함"
        return {
            "source": truth["source"],
            "error": error,
            "total": len(cases),
            "failed": len(cases),
        }
    got = {item["id"]: item.get("verdict") for item in result.impact}
    rows = []
    for case in truth["cases"]:
        verdict = got.get(case["id"])
        rows.append(
            {
                "id": case["id"],
                "label_ko": case.get("label_ko", case["id"]),
                "expect": case["expect"],
                "got": verdict,
                "ok": verdict == case["expect"],
                "under": critical_under(verdict, case["expect"]),
            }
        )
    return {
        "source": truth["source"],
        "total": len(rows),
        "failed": sum(not row["ok"] for row in rows),
        "restricted": sum(row["expect"] in RESTRICTED for row in rows),
        "unknown_expected": sum(row["expect"] == "UNKNOWN" for row in rows),
        "under": sum(row["under"] for row in rows),
        "cases": rows,
    }


def passed(result: dict | None) -> bool:
    return result is not None and not result.get("error") and result.get("failed") == 0


def failure_note(result: dict) -> str:
    """독립 정답 평가가 실패했을 때 수정안에 남기는 메모."""
    if result.get("error"):
        return f"독립 정답 평가를 하지 못했다({result['error'][:200]}): 승인할 수 없다"
    return (
        f"독립 정답 평가에서 {result['total']}건 중 {result['failed']}건이 틀렸다"
        f"(치명적 과소판정 {result.get('under', 0)}건): 승인할 수 없다"
    )
