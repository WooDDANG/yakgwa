"""규칙 데이터(JSON) 읽기와 검사.

형식은 제안서(docs/architecture/약과 규정 데이터 중심 유지보수 구조 제안.md) 3장의 규칙 행이다.

    {
      "release": "policy-2026.11.30",
      "ingredient_aliases": {"amfetamine": ["amphetamine", "dexamphetamine"]},
      "rules": [{"rule_id": "...", "country": "JP", ...}]
    }

폴더(예: data/policies/)를 주면 그 아래 *.json을 모두 합친다. 점검기는 규칙을 읽기만 한다.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from checker.tables import term_key

CONDITION_TYPES = (
    "PROHIBITED",
    "PERMIT_REQUIRED",
    "CONCENTRATION_MAX",
    "TOTAL_AMOUNT_MAX",
    "SUPPLY_DAYS_MAX",
    "PRODUCT_FORM_LIMIT",
    "DOCUMENT_REQUIRED",
)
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
NEEDS_VALUE = ("CONCENTRATION_MAX", "TOTAL_AMOUNT_MAX", "SUPPLY_DAYS_MAX")


@dataclass
class RuleSet:
    release: str | None = None
    rules: list[dict] = field(default_factory=list)
    aliases: dict[str, list[str]] = field(default_factory=dict)  # 기준 성분 → 다른 이름들

    def terms(self, inn: str) -> list[str]:
        """기준 성분과 그 별칭의 대조용 키."""
        names = [inn, *self.aliases.get(inn, []), *self.aliases.get(inn.lower(), [])]
        return list(dict.fromkeys(term_key(name) for name in names))


def stricter(old_verdict: str, new_verdict: str) -> bool:
    """새 판정이 이전보다 엄격한가(같으면 False)."""
    return VERDICTS.index(new_verdict) < VERDICTS.index(old_verdict)


def validate_rule(rule: dict) -> list[str]:
    rule_id = rule.get("rule_id", "?")
    errors = [f"{rule_id}: {name} 없음" for name in REQUIRED_FIELDS if not rule.get(name)]
    if not (rule.get("source_id") or rule.get("source_url")):
        errors.append(f"{rule_id}: source_id나 source_url이 필요하다")
    if rule.get("condition_type") and rule["condition_type"] not in CONDITION_TYPES:
        errors.append(f"{rule_id}: 알 수 없는 condition_type {rule['condition_type']!r}")
    verdict = rule.get("verdict_if_triggered")
    if verdict and verdict not in VERDICTS:
        errors.append(f"{rule_id}: 알 수 없는 verdict_if_triggered {verdict!r}")
    if rule.get("condition_type") in NEEDS_VALUE and (
        rule.get("value") is None or not rule.get("unit")
    ):
        errors.append(f"{rule_id}: {rule['condition_type']}에는 value와 unit이 필요하다")
    return errors


def load_rules(path: Path) -> RuleSet:
    files = sorted(path.rglob("*.json")) if path.is_dir() else [path]
    ruleset = RuleSet()
    releases: list[str] = []
    for file in files:
        data = json.loads(file.read_text(encoding="utf-8"))
        if data.get("release"):
            releases.append(str(data["release"]))
        ruleset.rules.extend(data.get("rules", []))
        for inn, names in data.get("ingredient_aliases", {}).items():
            ruleset.aliases.setdefault(inn, []).extend(names)
    errors = [error for rule in ruleset.rules for error in validate_rule(rule)]
    ids = [rule.get("rule_id") for rule in ruleset.rules]
    errors += [
        f"{rule_id}: rule_id 중복" for rule_id in sorted({i for i in ids if ids.count(i) > 1})
    ]
    if errors:
        raise ValueError("규칙 데이터 오류:\n" + "\n".join(errors))
    ruleset.release = ", ".join(dict.fromkeys(releases)) or None
    return ruleset
