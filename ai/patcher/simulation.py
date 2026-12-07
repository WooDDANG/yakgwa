"""격리 판정 실행(#323): 기준 정책과 후보 정책으로 대표 입력을 실제 BE 판단 엔진에서 판정한다.

실제 BE 판단 엔진은 보통 MySQL에 적재한 정책 버전으로 판정한다. 여기서는 정책 원본 파일
묶음을 적재하지 않고 BE의 격리 판정 진입점(`be/src/loaders/simulate-assessments.ts`, 적재와 같은
`parsePolicyFiles`와 판정 API와 같은 `assessSelection`)에 넣는다. 진입점은 RepoRunner의 일회용
컨테이너(네트워크 없음, 환경 변수·비밀값 없음, ADR-0007) 안에서 돈다. 판단 엔진 코드는 기준
커밋의 것이고, 정책 원본만 기준 또는 후보로 바꾼다.

- `RepoSimulator`: 연구 에이전트의 `AssessmentSimulator`(`simulate_assessment` 도구)다.
- `impact_rows`·`representative_fixtures`: 수정안 검증의 대표 입력 판정 비교
  (`options.assessment_impact`)가 쓴다. 결과는 변경 보고서의 Shadow Impact Diff 행(`ImpactRow`)이다.

대표 입력의 품목은 정책 원본의 품목기준코드(`medications/<코드>.json`)로 가리키고, 판정 결과의
기준은 규정 ID다. 개인정보를 넣지 않는다.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Protocol

from checker.rules import VERDICTS
from patcher.runner import SimulationError
from patcher.target import DATA_DIR

POLICY_PREFIX = f"{DATA_DIR}/"
MEDICATION_PREFIX = f"{DATA_DIR}/medications/"
REGULATION_PREFIX = f"{DATA_DIR}/regulations/"
# 수정안 검증의 대표 입력 수량(품목의 함량 기준 단위). 며칠분·수량 한도를 넘지 않는 쪽과 넘는 쪽
REPRESENTATIVE_QUANTITIES = (30, 120)

__all__ = [
    "RepoSimulator",
    "SimulationError",
    "impact_rows",
    "representative_fixtures",
    "to_engine_fixture",
]


class Assessor(Protocol):
    """저장소 사본으로 BE 형식의 대표 입력을 판정한다(RepoRunner.assess)."""

    def assess(self, files: dict[str, bytes], fixtures: list[dict]) -> dict: ...

    def problem(self) -> str | None: ...


def _answer(answer: dict) -> dict:
    """도구 입력의 답 → BE 답. null은 모름, 수는 quantity 답이다."""
    value = answer.get("value")
    if value is None:
        return {"questionId": answer["questionId"], "dontKnow": True}
    if isinstance(value, int | float) and not isinstance(value, bool):
        return {"questionId": answer["questionId"], "value": {"amount": value}}
    return {"questionId": answer["questionId"], "value": value}


def to_engine_fixture(fixture: dict) -> dict:
    """`simulate_assessment`의 합성 입력 → BE 격리 판정 진입점의 대표 입력(`SimulationFixture`)."""
    medications = []
    for item in fixture["medications"]:
        medication = {"medicationId": item["medicationId"]}
        if "quantity" in item:
            medication["quantity"] = item["quantity"]
        if "quantityUnit" in item:
            medication["unit"] = item["quantityUnit"]
        medications.append(medication)
    out = {"id": fixture["id"], "destination": fixture["destination"], "medications": medications}
    if fixture.get("answers"):
        out["answers"] = [_answer(answer) for answer in fixture["answers"]]
    return out


def _engine_only(files: dict[str, bytes]) -> dict[str, bytes]:
    return {path: content for path, content in files.items() if not path.startswith(POLICY_PREFIX)}


class RepoSimulator:
    """기준 커밋의 판단 엔진(저장소 사본)으로 정책 원본 묶음마다 대표 입력을 판정한다.

    engine은 기준 커밋의 저장소 사본(`repo_snapshot`)이다. 그 안의 정책 원본은 쓰지 않고,
    simulate에 준 정책 원본(`data/policies/` 경로)만 넣는다. 그래서 정책 원본에서 지운 파일은
    판정에서도 빠진다.
    """

    def __init__(self, assessor: Assessor, engine: dict[str, bytes]) -> None:
        self.assessor = assessor
        self.engine = _engine_only(engine)

    def problem(self) -> str | None:
        """판정할 수 없는 까닭(없으면 None). 검증 이미지가 없는 CI에서는 까닭이 있다."""
        return self.assessor.problem()

    def run(self, files: dict[str, bytes], fixtures: list[dict]) -> list[dict]:
        """BE 형식의 대표 입력을 판정한다. 입력마다 {"fixtureId", "verdict"[, "error"]} 하나.

        정책 원본이 적재 검증을 통과하지 못하면 모든 입력이 판정 없이(verdict None) 그 오류를 단다.
        """
        policies = {p: c for p, c in files.items() if p.startswith(POLICY_PREFIX)}
        report = self.assessor.assess({**self.engine, **policies}, fixtures)
        if not report.get("ok"):
            errors = "; ".join(str(e) for e in (report.get("errors") or [])[:5])
            reason = f"정책 원본 검증 실패: {errors or '까닭 없음'}"
            return [{"fixtureId": f["id"], "verdict": None, "error": reason} for f in fixtures]
        results = report.get("results") or []
        if len(results) != len(fixtures):
            raise SimulationError("격리 판정 결과 수가 대표 입력 수와 다르다")
        out = []
        for fixture, result in zip(fixtures, results, strict=True):
            row = {"fixtureId": fixture["id"], "verdict": result.get("verdict")}
            if result.get("error"):
                row["error"] = str(result["error"])[:400]
            out.append(row)
        return out

    def simulate(self, files: dict[str, bytes], fixtures: list[dict]) -> list[dict]:
        """`AssessmentSimulator`: 도구 입력 형식의 합성 입력을 판정한다."""
        return self.run(files, [to_engine_fixture(f) for f in fixtures])


# ---- 수정안 검증의 대표 입력 판정 비교 ------------------------------------------


def _countries(base: dict[str, bytes], changed: set[str]) -> list[str]:
    """수정안이 바꾼 규정의 나라. 규정을 바꾸지 않았으면 기준 정책의 모든 나라다."""

    def country(path: str) -> str | None:
        rest = path.removeprefix(REGULATION_PREFIX)
        return rest.split("/", 1)[0] if path.startswith(REGULATION_PREFIX) and "/" in rest else None

    touched = {c for c in map(country, changed) if c}
    return sorted(touched or {c for c in map(country, base) if c})


def representative_fixtures(
    base: dict[str, bytes], candidate: dict[str, bytes], changed: set[str]
) -> tuple[list[dict], dict[str, str]]:
    """수정안 검증의 대표 입력: 기준·후보 정책에 모두 있는 검토 품목 × 바뀐 나라 × 대표 수량.

    수량은 품목 첫 성분의 함량 기준 단위로 준다. (BE 형식 대표 입력, 입력 ID → 사람이 읽는 이름)
    """
    fixtures, labels = [], {}
    countries = _countries(base, changed)
    for path in sorted(p for p in base if p.startswith(MEDICATION_PREFIX) and p in candidate):
        code = path.removeprefix(MEDICATION_PREFIX).removesuffix(".json")
        try:
            item = json.loads(base[path])
            unit = item["ingredients"][0]["basisUnit"]
            name = str(item["productName"])
        except (ValueError, KeyError, IndexError, TypeError):
            continue  # 기준 정책의 형식이 틀린 품목은 대표 입력으로 쓰지 않는다
        for country in countries:
            for quantity in REPRESENTATIVE_QUANTITIES:
                fixture_id = f"{country}-{code}-{quantity}"
                fixtures.append(
                    {
                        "id": fixture_id,
                        "destination": country,
                        "medications": [{"medicationId": code, "quantity": quantity, "unit": unit}],
                    }
                )
                labels[fixture_id] = f"{name} {quantity}{unit}, {country}"
    return fixtures, labels


def _status(row: dict) -> str | None:
    verdict = row.get("verdict")
    return verdict.get("status") if isinstance(verdict, dict) else None


def impact_rows(before: list[dict], after: list[dict], labels: dict[str, str]) -> list[dict]:
    """기준·후보 판정 → Shadow Impact Diff 행(`ImpactRow`). 판정 상태가 느슨해지면 looser다."""
    after_by_id = {row["fixtureId"]: row for row in after}
    rows = []
    for old in before:
        new = after_by_id.get(old["fixtureId"], {})
        old_status, new_status = _status(old), _status(new)
        looser = (
            old_status in VERDICTS
            and new_status in VERDICTS
            and VERDICTS.index(new_status) > VERDICTS.index(old_status)
        )
        verdict = new.get("verdict") if isinstance(new.get("verdict"), dict) else {}
        rules = sorted({r for m in verdict.get("medications", []) for r in m.get("rules", {})})
        rows.append(
            {
                "id": old["fixtureId"],
                "label_ko": labels.get(old["fixtureId"], old["fixtureId"]),
                "before": old_status,
                "after": new_status,
                "changed": old_status != new_status,
                "looser": looser,
                "rules_after": rules,
            }
        )
    return rows


# 기준 커밋의 저장소 사본 → 그 판단 엔진으로 판정하는 실행기
SimulatorFactory = Callable[[dict[str, bytes]], RepoSimulator]
