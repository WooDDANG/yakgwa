"""실제 정책 원본(data/policies/)을 점검기의 규칙 행으로 옮기는 어댑터.

정책 원본의 형식은 data/policies/README.md를 따른다.

    data/policies/
    ├── release.json
    ├── medications/<품목기준코드>.json      # 점검기는 쓰지 않는다
    ├── regulations/<나라 코드>/<규정 ID>.json
    ├── sources/<출처 ID>.json
    ├── ingredient-groups/<이름>.json
    ├── ingredient-classifications/<나라 코드>.json  # 점검기는 쓰지 않는다
    ├── ingredient-links/<나라 코드>.json            # 점검기는 쓰지 않는다
    └── jp-reference/<테이블 이름>.json              # 일본 참조·설계 기록(#458·#460), 점검기 안 씀

규정 하나를 대상 성분마다 규칙 행 하나로 펼친다(성분군은 성분군 파일의 성분으로 펼친다).
행의 rule_id는 `<규정 ID>:<성분>`이고, 성분이 아닌 대상(ALL·MEDICATION_CLASS·DESTINATION_CLASS)은
성분을 `*`로 둔다. 규정의 근거 출처는 evidence[].sourceId(BE 출처 ID)를 source_ids에 남긴다.
형식을 알 수 없는 파일이나 값이 있으면 조용히 넘기지 않고 이유를 모아 ValueError로 실패한다.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path

from checker.capabilities import RULE_TYPES

# 기준 값이 없는 ruleType의 판정. 기준 값이 있는 ruleType은 parameters.onExceed를 쓴다.
VERDICT_OF = {
    "prohibited": "PROHIBITED",
    "approval_required": "APPROVAL_REQUIRED",
    "requires_review": "UNKNOWN",
    "no_restriction_found": "NO_RESTRICTION_FOUND",
}
NON_INGREDIENT_TARGETS = ("ALL", "MEDICATION_CLASS", "DESTINATION_CLASS")
KNOWN_DIRS = (
    "medications",
    "regulations",
    "sources",
    "ingredient-groups",
    "ingredient-classifications",  # 점검기는 쓰지 않는다
    "ingredient-links",  # 점검기는 쓰지 않는다
    "jp-reference",  # 점검기는 쓰지 않는다. 패처와 연구가 read_jp_reference로 읽는다
)
KNOWN_FILES = ("release.json",)


@dataclass
class PolicySource:
    rules: list[dict] = field(default_factory=list)
    regulation_count: int = 0
    reviewed_on: str | None = None


def regulation_record(
    country: str, regulation_id: str, data: dict, groups: dict[str, list[str]]
) -> dict:
    """점검과 연구가 함께 쓰는 기준 정책의 규정, 적용 대상, 성분군 및 근거."""
    target = data.get("target") or {}
    return {
        "regulationId": regulation_id,
        "path": f"data/policies/regulations/{country}/{regulation_id}.json",
        "jurisdiction": country,
        "direction": data.get("direction"),
        "ruleType": data.get("ruleType"),
        "target": target,
        "ingredients": list(
            target.get("ingredients") or groups.get(target.get("ingredientGroup"), [])
        ),
        "parameters": data.get("parameters"),
        "effectiveFrom": data.get("effectiveFrom"),
        "effectiveTo": data.get("effectiveTo"),
        "evidence": [
            {"sourceId": item["sourceId"], "locator": item.get("locator")}
            for item in data.get("evidence") or []
        ],
    }


def is_policy_source(path: Path) -> bool:
    """정책 원본 폴더인가(regulations/ 폴더가 있으면 그렇다)."""
    return path.is_dir() and (path / "regulations").is_dir()


def _read(file: Path, errors: list[str]) -> dict | None:
    try:
        data = json.loads(file.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"{file}: JSON이 아니다({exc})")
        return None
    if not isinstance(data, dict):
        errors.append(f"{file}: 알 수 없는 형식(객체가 아니다)")
        return None
    return data


def _number(value) -> int | float | None:
    """숫자나 십진수 문자열("500")을 숫자로 옮긴다."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        try:
            number = Decimal(value)
        except InvalidOperation:
            return None
        return int(number) if number == number.to_integral_value() else float(number)
    return None


class _Adapter:
    def __init__(self, root: Path):
        self.root = root
        self.errors: list[str] = []
        self.sources: dict[str, dict] = {}
        self.groups: dict[str, list[str]] = {}

    def run(self) -> PolicySource:
        result = PolicySource()
        self.check_layout()
        release = self.root / "release.json"
        if release.is_file():
            data = _read(release, self.errors)
            if data is not None:
                result.reviewed_on = data.get("reviewedOn")
        self.sources = self.read_folder("sources", ("url",))
        self.groups = {
            name: data["ingredients"]
            for name, data in self.read_folder("ingredient-groups", ("ingredients",)).items()
        }
        files = sorted((self.root / "regulations").glob("*/*.json"))
        for file in files:
            data = _read(file, self.errors)
            if data is not None:
                result.rules += self.adapt(file.parent.name, file.stem, file, data)
        result.regulation_count = len(files)
        if not files:
            self.errors.append(
                f"{self.root / 'regulations'}: 규정 파일(<나라 코드>/<규정 ID>.json)이 하나도 없다"
            )
        if self.errors:
            raise ValueError("정책 원본 읽기 오류:\n" + "\n".join(self.errors))
        return result

    def check_layout(self) -> None:
        """정책 원본에 없는 자리의 JSON은 형식을 알 수 없으므로 실패한다."""
        for file in sorted(self.root.rglob("*.json")):
            parts = file.relative_to(self.root).parts
            if len(parts) == 1 and parts[0] in KNOWN_FILES:
                continue
            if len(parts) == 2 and parts[0] in KNOWN_DIRS and parts[0] != "regulations":
                continue
            if len(parts) == 3 and parts[0] == "regulations":
                continue
            self.errors.append(f"{file}: 알 수 없는 형식(정책 원본에 없는 위치의 JSON)")

    def read_folder(self, name: str, required: tuple[str, ...]) -> dict[str, dict]:
        found = {}
        for file in sorted((self.root / name).glob("*.json")):
            data = _read(file, self.errors)
            if data is None:
                continue
            missing = [key for key in required if not data.get(key)]
            if missing:
                self.errors.append(f"{file}: 알 수 없는 형식({', '.join(missing)} 없음)")
                continue
            found[file.stem] = data
        return found

    def adapt(self, country: str, regulation_id: str, file: Path, data: dict) -> list[dict]:
        before = len(self.errors)

        def fail(reason: str) -> None:
            self.errors.append(f"{file}: {reason}")

        missing = [
            key
            for key in ("direction", "target", "ruleType", "parameters", "evidence")
            if key not in data
        ]
        if missing:
            fail(f"알 수 없는 형식({', '.join(missing)} 없음)")
            return []
        rule_type = data["ruleType"]
        if rule_type not in RULE_TYPES:
            fail(f"알 수 없는 ruleType {rule_type!r}")
        ingredients, applies_to = self.targets(data["target"], fail)
        source_ids = self.evidence(data["evidence"], fail)
        params = data["parameters"] if isinstance(data["parameters"], dict) else {}
        value, unit = (
            self.value(rule_type, params, fail) if rule_type in RULE_TYPES else (None, None)
        )
        if len(self.errors) > before:
            return []
        base = {
            "regulation_id": regulation_id,
            "country": country,
            "direction": data["direction"],
            "condition_type": rule_type,
            "value": value,
            "unit": unit,
            "product_form": None,
            "applies_to": applies_to,
            "verdict_if_triggered": VERDICT_OF.get(rule_type) or params.get("onExceed"),
            "effective_from": data.get("effectiveFrom"),
            "effective_until": data.get("effectiveTo"),
            "source_ids": source_ids,
            "policy_record": regulation_record(country, regulation_id, data, self.groups),
        }
        return [
            {"rule_id": f"{regulation_id}:{ingredient}", "ingredient_inn": ingredient, **base}
            for ingredient in ingredients
        ]

    def targets(self, target, fail) -> tuple[list[str], dict | None]:
        """대상 성분 목록과 성분이 아닌 대상의 설명."""
        kind = target.get("type") if isinstance(target, dict) else None
        if kind in NON_INGREDIENT_TARGETS:
            return ["*"], target
        if kind != "INGREDIENTS":
            fail(f"알 수 없는 target.type {kind!r}")
            return [], None
        if "ingredientGroup" in target:
            group = target["ingredientGroup"]
            if group not in self.groups:
                fail(f"성분군 {group!r}의 파일(ingredient-groups/{group}.json)이 없다")
                return [], None
            names = self.groups[group]
        else:
            names = target.get("ingredients")
        if not isinstance(names, list) or not names or not all(isinstance(n, str) for n in names):
            fail("대상 성분이 없다(target.ingredients나 성분군이 비었다)")
            return [], None
        return list(dict.fromkeys(names)), None

    def evidence(self, evidence, fail) -> list[str]:
        if not isinstance(evidence, list) or not evidence:
            fail("evidence가 비었다")
            return []
        ids = []
        for item in evidence:
            source_id = item.get("sourceId") if isinstance(item, dict) else None
            if not source_id:
                fail("evidence에 sourceId가 없는 항목이 있다")
            elif source_id not in self.sources:
                fail(f"출처 {source_id!r}의 파일(sources/{source_id}.json)이 없다")
            else:
                ids.append(source_id)
        return list(dict.fromkeys(ids))

    def value(self, rule_type: str, params: dict, fail) -> tuple[int | float | None, str | None]:
        if rule_type in VERDICT_OF:
            return None, None
        if params.get("onExceed") not in ("PROHIBITED", "APPROVAL_REQUIRED"):
            fail(f"{rule_type}의 parameters.onExceed를 알 수 없다: {params.get('onExceed')!r}")
        if rule_type == "days_supply_limit":
            raw, unit = params.get("maxDays"), "days"
        elif rule_type == "concentration_limit":
            raw, unit = params.get("maximum"), "%"
        elif rule_type == "count_limit":
            raw, unit = params.get("maxCount"), params.get("countUnit") or "개"
        else:  # quantity_limit
            raw, unit = params.get("maximum"), params.get("unit")
        number = _number(raw)
        if number is None or not unit:
            fail(f"{rule_type}의 기준 값이나 단위를 읽지 못했다")
        return number, unit


def load_policy_source(root: Path) -> PolicySource:
    return _Adapter(root).run()


def read_jp_reference(root: Path) -> dict[str, list[dict]]:
    """일본 참조·설계 기록(`jp-reference/<테이블>.json`)을 테이블 이름별 행 목록으로 읽는다.

    참조 데이터는 #458, 판정 설계·검수 기록은 #460이다.

    열 이름과 키(`substance_id`, `basis_id`, `list_id` 등)는 규칙 DB 그대로다.
    폴더가 없으면 빈 사전이고, 형식을 알 수 없는 파일이 있으면
    조용히 넘기지 않고 ValueError로 실패한다.
    """
    errors: list[str] = []
    tables: dict[str, list[dict]] = {}
    for file in sorted((root / "jp-reference").glob("*.json")):
        data = _read(file, errors)
        if data is not None and not isinstance(data.get("rows"), list):
            errors.append(f"{file}: 알 수 없는 형식(rows 목록이 없다)")
        elif data is not None:
            tables[file.stem] = data["rows"]
    if errors:
        raise ValueError("일본 참조 데이터 읽기 오류:\n" + "\n".join(errors))
    return tables


def interpretation_bound_rules(tables: dict[str, list[dict]]) -> dict[str, list[str]]:
    """해석에 기댄 결정(`is_interpretation`=1)에 묶인 확정 규칙 → 결정 ID 목록(#460).

    patcher는 이 규칙을 자동으로 고치지 않고 사람 확인으로 넘긴다(규칙 DB README 7절).
    규칙 ID 순이고
    BE의 `interpretationBoundRules`와 같은 결과다. 설계 기록 테이블이 없으면 ValueError다.
    """
    for table in ("decisions", "curated_rule_decisions"):
        if table not in tables:
            raise ValueError(f"jp-reference/{table}.json이 없어 해석 결정의 규칙을 알 수 없다")
    interpretation = {d["decision_id"] for d in tables["decisions"] if d["is_interpretation"] == 1}
    bound: dict[str, list[str]] = {}
    for link in tables["curated_rule_decisions"]:
        if link["decision_id"] in interpretation:
            bound.setdefault(link["rule_id"], []).append(link["decision_id"])
    return {rule_id: sorted(ids) for rule_id, ids in sorted(bound.items())}


def draft_rule_places(tables: dict[str, list[dict]]) -> dict[str, list[str]]:
    """초안 규칙 ID → 간 곳(`curated` 확정·`merged` 흡수·`dropped` 삭제). 한 곳이어야 한다."""
    places: dict[str, list[str]] = {d["rule_id"]: [] for d in tables.get("draft_rules", [])}
    for rule in tables.get("curated_rules", []):
        if rule["rule_id"] in places:
            places[rule["rule_id"]].append("curated")
    # 초안에 없는 ID를 가리키는 행은 외래 키 검사가 잡는다(BE의 draftPlaces와 같다)
    for merge in tables.get("curated_rule_merges", []):
        if merge["draft_rule_id"] in places:
            places[merge["draft_rule_id"]].append("merged")
    for dropped in tables.get("curated_dropped", []):
        if dropped["draft_rule_id"] in places:
            places[dropped["draft_rule_id"]].append("dropped")
    return places
