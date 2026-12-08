"""규칙 데이터(JSON) 읽기와 검사.

형식은 제안서(docs/architecture/약과 규정 데이터 중심 유지보수 구조 제안.md) 3장의 규칙 행이다.

    {
      "release": "policy-2026.11.30",
      "ingredient_aliases": {"amfetamine": ["amphetamine", "dexamphetamine"]},
      "rules": [{"rule_id": "...", "country": "JP", ...}]
    }

폴더를 주면 그 아래 *.json을 모두 합친다. 이 데모 형식은 시연용 대상(ai/demo-target)이 쓴다.
데모 형식의 예전 조건 유형 이름(PERMIT_REQUIRED 등)은 읽을 때 판정 엔진의 ruleType으로, 예전 점검기
출처 ID는 출처 directory로 지금 BE 출처 ID로 옮긴다.
실제 정책 원본 폴더(data/policies/, regulations/가 있는 폴더)를 주면 checker.policy_source의
어댑터가 규정·출처·성분군을 같은 규칙 행으로 옮긴다. 점검기는 규칙을 읽기만 한다.

어느 형식이든 읽은 규칙이 0개이거나 형식을 알 수 없는 파일이 있으면 이유와 함께 실패한다.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from checker.capabilities import LEGACY_CONDITIONS, RULE_TYPES, VALUE_TYPES
from checker.ingredient_names import IngredientNames, load_ingredient_names
from checker.policy_source import is_policy_source, load_policy_source
from checker.source_directory import default_directory
from checker.tables import term_key

# 조건 유형은 판정 엔진의 ruleType이다(capability 목록에서 읽는다, #268).
CONDITION_TYPES = RULE_TYPES
# 표 대조가 값을 고치자고 하지 않는 조건(판단 보류·제한 미발견 규정은 사람이 정한 값이다).
SOURCE_ONLY_CONDITIONS = ("requires_review", "no_restriction_found")
# 엄격한 순서(제안서 3.1절, AI 계획서 5.3절).
VERDICTS = ("PROHIBITED", "UNKNOWN", "APPROVAL_REQUIRED", "NO_RESTRICTION_FOUND")
REQUIRED_FIELDS = (
    "rule_id",
    "country",
    "direction",
    "ingredient_inn",
    "condition_type",
    "verdict_if_triggered",
)
NEEDS_VALUE = VALUE_TYPES


@dataclass
class RuleSet:
    release: str | None = None
    rules: list[dict] = field(default_factory=list)
    aliases: dict[str, list[str]] = field(default_factory=dict)  # 기준 성분 → 다른 이름들
    format: str = "demo"  # "demo" 또는 "policy-source"(실제 정책 원본)
    regulation_count: int | None = None  # 실제 원본에서 읽은 규정 수(규칙 행은 성분마다 펼친 수)
    # 성분 표기 표(#367). 있으면 모든 언어의 표기를 INN으로 바꿔 대조한다(실제 정책 원본 형식).
    names: IngredientNames | None = None

    def loaded(self) -> dict:
        """점검 결과에 남기는 읽은 규칙 수."""
        return {
            "format": self.format,
            "regulations": self.regulation_count,
            "rules": len(self.rules),
        }

    def terms(self, inn: str) -> list[str]:
        """기준 성분과 그 별칭의 대조용 키(성분 표기 표가 있으면 표의 모든 표기)."""
        names = [inn, *self.aliases.get(inn, []), *self.aliases.get(inn.lower(), [])]
        keys = [term_key(name) for name in names]
        if self.names is not None:
            keys += self.names.keys_of(inn)
        return list(dict.fromkeys(keys))

    def import_rules(self, country: str) -> list[dict]:
        """같은 국가에서 수입 규정과 비교할 수 있는 규칙 행."""
        return [
            rule
            for rule in self.rules
            if rule.get("country") == country and rule.get("direction") in ("IMPORT", "BOTH")
        ]


def stricter(old_verdict: str, new_verdict: str) -> bool:
    """새 판정이 이전보다 엄격한가(같으면 False)."""
    return VERDICTS.index(new_verdict) < VERDICTS.index(old_verdict)


def validate_rule(rule: dict) -> list[str]:
    rule_id = rule.get("rule_id", "?")
    errors = [f"{rule_id}: {name} 없음" for name in REQUIRED_FIELDS if not rule.get(name)]
    if not (rule.get("source_id") or rule.get("source_ids")):
        errors.append(f"{rule_id}: source_id(BE 출처 ID)가 필요하다")
    if rule.get("condition_type") and rule["condition_type"] not in CONDITION_TYPES:
        errors.append(
            f"{rule_id}: 판정 엔진에 없는 condition_type {rule['condition_type']!r}"
            f"(엔진의 ruleType: {', '.join(CONDITION_TYPES)})"
        )
    verdict = rule.get("verdict_if_triggered")
    if verdict and verdict not in VERDICTS:
        errors.append(f"{rule_id}: 알 수 없는 verdict_if_triggered {verdict!r}")
    if rule.get("condition_type") in NEEDS_VALUE and (
        rule.get("value") is None or not rule.get("unit")
    ):
        errors.append(f"{rule_id}: {rule['condition_type']}에는 value와 unit이 필요하다")
    return errors


def load_rules(path: Path, names: IngredientNames | None = None) -> RuleSet:
    """규칙 데이터를 읽는다. names는 실제 정책 원본에 쓰는 성분 표기 표(기본: 저장소의 표)."""
    if is_policy_source(path):
        source = load_policy_source(path)
        ruleset = RuleSet(
            rules=source.rules,
            format="policy-source",
            regulation_count=source.regulation_count,
            names=names if names is not None else load_ingredient_names(),
        )
        _check(ruleset)
        return ruleset
    files = sorted(path.rglob("*.json")) if path.is_dir() else [path]
    ruleset = RuleSet()
    releases: list[str] = []
    unknown: list[str] = []
    for file in files:
        data = json.loads(file.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("rules"), list):
            unknown.append(
                f"{file}: 알 수 없는 형식(데모 형식의 rules 목록도, 정책 원본 폴더도 아니다)"
            )
            continue
        if data.get("release"):
            releases.append(str(data["release"]))
        ruleset.rules.extend(
            _with_current_source(_with_engine_condition(rule)) for rule in data.get("rules", [])
        )
        for inn, names in data.get("ingredient_aliases", {}).items():
            ruleset.aliases.setdefault(inn, []).extend(names)
    if unknown:
        raise ValueError("규칙 데이터 오류:\n" + "\n".join(unknown))
    if not files:
        raise ValueError(f"규칙 데이터 오류: {path}에 JSON 파일이 없다")
    _check(ruleset)
    ruleset.release = ", ".join(dict.fromkeys(releases)) or None
    return ruleset


def _with_engine_condition(rule) -> dict:
    """데모 형식 규칙의 예전 조건 유형 이름(예: PERMIT_REQUIRED)을 판정 엔진의 ruleType으로 옮긴다.

    엔진에 없는 유형(예: DOCUMENT_REQUIRED)은 옮기지 않고 그대로 두어 검사에서 실패하게 한다.
    """
    if not isinstance(rule, dict):
        return rule
    condition = LEGACY_CONDITIONS.get(rule.get("condition_type"))
    if condition in CONDITION_TYPES:
        return {**rule, "condition_type": condition}
    return rule


def _with_current_source(rule) -> dict:
    """데모 형식 규칙(ai/demo-target, ai/examples)의 예전 점검기 출처 ID → 지금 ID."""
    if not isinstance(rule, dict) or not rule.get("source_id"):
        return rule
    return {**rule, "source_id": default_directory().current_id(rule["source_id"])}


def _check(ruleset: RuleSet) -> None:
    errors = [error for rule in ruleset.rules for error in validate_rule(rule)]
    ids = [rule.get("rule_id") for rule in ruleset.rules]
    errors += [
        f"{rule_id}: rule_id 중복" for rule_id in sorted({i for i in ids if ids.count(i) > 1})
    ]
    if errors:
        raise ValueError("규칙 데이터 오류:\n" + "\n".join(errors))
