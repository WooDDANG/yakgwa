"""합성 입력 판정 비교 도구: 기준 규정과 후보 규정을 주입한 격리 판정 실행기로 판정한다."""

from __future__ import annotations

import json

from core.runner import SimulationError
from core.target import DATA_DIR
from researcher.tools._common import NULLABLE_STRING, Tool, array, obj
from researcher.tools.context import JURISDICTION, ResearchContext, ToolError

REGULATION_PATH = r"^data/policies/regulations/[A-Z]{2}/[a-z0-9]+(-[a-z0-9]+)*\.json$"


def simulate_assessment(ctx: ResearchContext, args: dict) -> dict:
    fixtures, candidates = args["fixtures"], args.get("candidateFiles", [])
    base = ctx.base_files
    known = {
        path.rsplit("/", 1)[-1].removesuffix(".json")
        for path in base
        if path.startswith(f"{DATA_DIR}/medications/")
    }
    unknown = sorted({m["medicationId"] for f in fixtures for m in f["medications"]} - known)
    if unknown:
        # 합성 입력은 정책 원본의 검토 품목만 쓴다(사용자 입력·개인정보를 넣지 않는다)
        raise ToolError(
            "UNKNOWN_MEDICATION",
            f"기준 커밋의 정책 원본에 없는 품목이다: {', '.join(unknown)}",
        )
    if ctx.simulator is None:
        return {
            "status": "UNAVAILABLE",
            "reason": "격리된 판정 실행기가 연결되지 않았다. 판정 영향은 사람이 확인한다",
            "results": [],
        }
    candidate = dict(base)
    for item in candidates:
        candidate[item["path"]] = (
            json.dumps(item["content"], ensure_ascii=False, indent=2) + "\n"
        ).encode()
    try:
        before = ctx.simulator.simulate(dict(base), fixtures)
        after = ctx.simulator.simulate(candidate, fixtures)
    except SimulationError as exc:
        return {
            "status": "UNAVAILABLE",
            "reason": f"격리 판정 실행 실패: {exc}. 판정 영향은 사람이 확인한다",
            "results": [],
        }
    results = []
    for fixture, old, new in zip(fixtures, before, after, strict=True):
        results.append(
            {
                "fixtureId": fixture["id"],
                "base": old,
                "candidate": new,
                "changed": old.get("verdict") != new.get("verdict"),
            }
        )
    return {"status": "COMPARED", "reason": None, "results": results}


TOOLS = (
    Tool(
        "simulate_assessment",
        "합성 입력(정책 원본의 검토 품목만)을 기준 규정과 후보 규정으로 각각 판정해 비교한다. 후보"
        " 규정 파일은 메모리에서만 덮어쓴다. 판정은 실제 BE 판단 엔진을 격리 실행한 것이다. verdict는"
        " 대표 판정 상태(status), 품목별 판정과 적용 규정 ID별 상태, 추가 질문 ID다. medicationId는"
        " 품목기준코드, quantity는 양의 정수다. 답의 questionId는 `<fieldId>:<medicationId>`"
        "(예: medication.dailyDose:197900575)이고 value가 수면 quantity 답, null이면 모름이다."
        " 판정 실행기가 없거나 실행하지 못하면 UNAVAILABLE이다.",
        obj(
            {
                "fixtures": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 10,
                    "items": obj(
                        {
                            "id": {"type": "string", "pattern": r"^[A-Za-z0-9_-]{1,40}$"},
                            "destination": {"type": "string", "pattern": JURISDICTION},
                            "medications": {
                                "type": "array",
                                "minItems": 1,
                                "maxItems": 5,
                                "items": obj(
                                    {
                                        "medicationId": {
                                            "type": "string",
                                            "pattern": r"^[0-9A-Za-z-]{1,40}$",
                                        },
                                        "quantity": {"type": "number", "minimum": 0},
                                        "quantityUnit": {"type": "string", "maxLength": 20},
                                    },
                                    ("medicationId",),
                                ),
                            },
                            "answers": {
                                "type": "array",
                                "maxItems": 20,
                                "items": obj(
                                    {
                                        "questionId": {"type": "string", "maxLength": 120},
                                        "value": {"type": ["string", "number", "boolean", "null"]},
                                    },
                                    ("questionId", "value"),
                                ),
                            },
                        },
                        ("id", "destination", "medications"),
                    ),
                },
                "candidateFiles": {
                    "type": "array",
                    "maxItems": 5,
                    "items": obj(
                        {
                            "path": {"type": "string", "pattern": REGULATION_PATH},
                            "content": {"type": "object"},
                        },
                        ("path", "content"),
                    ),
                },
            },
            ("fixtures",),
        ),
        obj(
            {
                "status": {"enum": ["COMPARED", "UNAVAILABLE"]},
                "reason": NULLABLE_STRING,
                "results": array(
                    {
                        "type": "object",
                        "required": ["fixtureId", "base", "candidate", "changed"],
                    }
                ),
            },
            ("status", "reason", "results"),
        ),
        simulate_assessment,
    ),
)
