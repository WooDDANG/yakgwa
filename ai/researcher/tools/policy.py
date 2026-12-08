"""현행 규정 도구(기준 커밋의 `data/policies/`와 capability 목록): 규정 검색, 성분명 해석, 규칙 지원 여부."""

from __future__ import annotations

import json

from checker.capabilities import Capabilities
from checker.tables import term_key
from researcher.tools._common import (
    NULLABLE_STRING,
    SOURCE_ID_SCHEMA,
    STRINGS,
    Tool,
    array,
    evidence_refs,
    obj,
)
from researcher.tools.context import COMMIT, JURISDICTION, POLICY_DIR, ResearchContext, ToolError

MAX_RULES = 40
MAX_CANDIDATES = 10
TARGET_TYPES = ["ALL", "INGREDIENTS", "MEDICATION_CLASS", "DESTINATION_CLASS"]


def _regulations(ctx: ResearchContext) -> list[dict]:
    """기준 커밋의 규정 파일을 성분군까지 펼친 목록."""
    files = ctx.base_files
    groups = {
        path.rsplit("/", 1)[-1].removesuffix(".json"): json.loads(content).get("ingredients", [])
        for path, content in files.items()
        if path.startswith(f"{POLICY_DIR}/ingredient-groups/") and path.endswith(".json")
    }
    found = []
    for path in sorted(files):
        parts = path.split("/")
        if len(parts) != 5 or parts[2] != "regulations" or not path.endswith(".json"):
            continue
        data = json.loads(files[path])
        target = data.get("target") or {}
        ingredients = list(
            target.get("ingredients") or groups.get(target.get("ingredientGroup"), [])
        )
        found.append(
            {
                "regulationId": parts[4].removesuffix(".json"),
                "path": path,
                "jurisdiction": parts[3],
                "direction": data.get("direction"),
                "ruleType": data.get("ruleType"),
                "target": target,
                "ingredients": ingredients,
                "parameters": data.get("parameters"),
                "effectiveFrom": data.get("effectiveFrom"),
                "effectiveTo": data.get("effectiveTo"),
                "evidence": evidence_refs(data.get("evidence")),
            }
        )
    return found


def search_policy_rules(ctx: ResearchContext, args: dict) -> dict:
    ingredient = term_key(args["ingredient"]) if args.get("ingredient") else None
    rules = [
        rule
        for rule in _regulations(ctx)
        if (args.get("jurisdiction") in (None, rule["jurisdiction"]))
        and (args.get("regulationId") in (None, rule["regulationId"]))
        and (args.get("ruleType") in (None, rule["ruleType"]))
        and (args.get("targetType") in (None, rule["target"].get("type")))
        and (ingredient is None or ingredient in {term_key(i) for i in rule["ingredients"]})
    ]
    return {
        "baseCommit": ctx.base_commit,
        "total": len(rules),
        "rules": rules[:MAX_RULES],
        "truncated": len(rules) > MAX_RULES,
    }


def _policy_ingredients(ctx: ResearchContext) -> dict[str, set[str]]:
    """기준 커밋의 정책 원본에 있는 성분 INN → 나온 곳(규정·성분군·품목)."""
    found: dict[str, set[str]] = {}
    for rule in _regulations(ctx):
        for name in rule["ingredients"]:
            found.setdefault(name, set()).add(f"regulation:{rule['regulationId']}")
    for path, content in ctx.base_files.items():
        if path.startswith(f"{POLICY_DIR}/ingredient-groups/") and path.endswith(".json"):
            for name in json.loads(content).get("ingredients", []):
                found.setdefault(name, set()).add(f"ingredient-group:{path.rsplit('/', 1)[-1]}")
        elif path.startswith(f"{POLICY_DIR}/medications/") and path.endswith(".json"):
            for item in json.loads(content).get("ingredients", []):
                if item.get("whoInn"):
                    found.setdefault(item["whoInn"], set()).add("medication")
    return found


def _official_aliases(ctx: ResearchContext) -> list[tuple[str, dict]]:
    """공식 표 출처(통제 성분 목록 등)의 지금 판 행: (출처 ID, 행)."""
    rows = []
    for source in ctx.checker_sources:
        if source.table:
            rows += [(source.id, row) for row in ctx.store.load_rows(source.id) or []]
    return rows


def resolve_substance(ctx: ResearchContext, args: dict) -> dict:
    """원문 성분명을 정책 원본의 INN으로 맞춘다. 하나로 정해지지 않으면 후보만 돌려준다."""
    key = term_key(args["name"])
    if not key:
        raise ToolError("INVALID_NAME", "성분명이 비었다")
    policy = _policy_ingredients(ctx)
    by_key: dict[str, str] = {term_key(inn): inn for inn in policy}
    candidates: dict[str, dict] = {}

    def add(inn: str, match: str, source: str) -> None:
        item = candidates.setdefault(
            inn,
            {"inn": inn, "inPolicy": inn in policy, "matches": [], "sources": []},
        )
        if match not in item["matches"]:
            item["matches"].append(match)
        if source not in item["sources"]:
            item["sources"].append(source)

    if key in by_key:
        inn = by_key[key]
        add(inn, "EXACT_INN", "policy:" + ",".join(sorted(policy[inn])))
    for source_id, row in _official_aliases(ctx):
        aliases = row.get("aliases") or []
        if key not in aliases:
            continue
        in_policy = [by_key[a] for a in aliases if a in by_key]
        for inn in in_policy or [row.get("name") or row.get("key")]:
            add(inn, "OFFICIAL_ALIAS", f"snapshot:{source_id}#row:{row.get('key')}")
    exact = bool(candidates)
    if not exact and len(key) >= 4:
        # 부분 일치는 확정하지 않는다(염·에스터 이름, 비슷한 성분명은 사람이나 근거로 가린다)
        for alias_key, inn in sorted(by_key.items()):
            if key in alias_key or alias_key in key:
                add(inn, "PARTIAL", "policy:" + ",".join(sorted(policy[inn])))
    items = sorted(candidates.values(), key=lambda c: (not c["inPolicy"], c["inn"]))
    status = (
        "NOT_FOUND"
        if not items
        else "RESOLVED"
        if exact and len(items) == 1 and items[0]["inPolicy"]
        else "AMBIGUOUS"
    )
    return {
        "query": args["name"],
        "normalized": key,
        "status": status,
        "resolved": items[0]["inn"] if status == "RESOLVED" else None,
        "candidates": items[:MAX_CANDIDATES],
        "truncated": len(items) > MAX_CANDIDATES,
    }


def check_rule_support(ctx: ResearchContext, args: dict) -> dict:
    capabilities = Capabilities.from_files(ctx.base_files)
    rule_type = args["ruleType"]
    capability = capabilities.get(rule_type)
    reasons = capabilities.support(
        rule_type,
        target_type=args.get("targetType"),
        parameters=args["parameters"] if "parameters" in args else None,
        inputs=args.get("requiredInputs", []),
    )
    return {
        "ruleType": rule_type,
        "supported": not reasons,
        "reasons": reasons,
        "capability": None
        if capability is None
        else {
            "description": capability.description,
            "acceptedTargets": list(capability.accepted_targets),
            "parameters": capability.parameters,
            "possibleInputs": list(capability.possible_inputs),
        },
        "knownRuleTypes": sorted(capabilities.rule_types),
    }


TOOLS = (
    Tool(
        "search_policy_rules",
        "기준 커밋의 정책 원본(data/policies/)에서 현행 규정을 찾는다. 성분군은 성분으로 펼친다."
        " 작업 트리나 다른 커밋은 읽지 않는다.",
        obj(
            {
                "jurisdiction": {"type": "string", "pattern": JURISDICTION},
                "regulationId": SOURCE_ID_SCHEMA,
                "ingredient": {"type": "string", "minLength": 1, "maxLength": 200},
                "ruleType": {"type": "string", "pattern": r"^[a-z_]{1,60}$"},
                "targetType": {"enum": TARGET_TYPES},
            }
        ),
        obj(
            {
                "baseCommit": {"type": "string", "pattern": COMMIT.pattern},
                "total": {"type": "integer"},
                "rules": array(
                    {
                        "type": "object",
                        "required": ["regulationId", "path", "ruleType", "target"],
                    },
                    MAX_RULES,
                ),
                "truncated": {"type": "boolean"},
            },
            ("baseCommit", "total", "rules", "truncated"),
        ),
        search_policy_rules,
    ),
    Tool(
        "resolve_substance",
        "원문 성분명을 기준 커밋 정책 원본의 INN으로 맞춘다. 정책 원본의 INN이나 공식 표의 별명과"
        " 정확히 하나로 맞을 때만 RESOLVED다. 여럿이거나 부분 일치면 AMBIGUOUS와 후보를 돌려주며"
        " 추측하지 않는다.",
        obj({"name": {"type": "string", "minLength": 1, "maxLength": 200}}, ("name",)),
        obj(
            {
                "query": {"type": "string"},
                "normalized": {"type": "string"},
                "status": {"enum": ["RESOLVED", "AMBIGUOUS", "NOT_FOUND"]},
                "resolved": NULLABLE_STRING,
                "candidates": array(
                    obj(
                        {
                            "inn": {"type": "string"},
                            "inPolicy": {"type": "boolean"},
                            "matches": array({"enum": ["EXACT_INN", "OFFICIAL_ALIAS", "PARTIAL"]}),
                            "sources": STRINGS,
                        },
                        ("inn", "inPolicy", "matches", "sources"),
                    ),
                    MAX_CANDIDATES,
                ),
                "truncated": {"type": "boolean"},
            },
            ("query", "normalized", "status", "resolved", "candidates", "truncated"),
        ),
        resolve_substance,
    ),
    Tool(
        "check_rule_support",
        "규칙 유형·적용 대상 유형·파라미터·필요 입력을 기준 커밋의 판정 엔진 capability 목록과 대조해"
        " 지원 여부와 이유를 돌려준다.",
        obj(
            {
                "ruleType": {"type": "string", "minLength": 1, "maxLength": 60},
                "targetType": {"type": "string", "maxLength": 60},
                "parameters": {"type": "object"},
                "requiredInputs": {
                    "type": "array",
                    "items": {"type": "string", "maxLength": 100},
                    "maxItems": 20,
                },
            },
            ("ruleType",),
        ),
        obj(
            {
                "ruleType": {"type": "string"},
                "supported": {"type": "boolean"},
                "reasons": STRINGS,
                "capability": {"type": ["object", "null"]},
                "knownRuleTypes": STRINGS,
            },
            ("ruleType", "supported", "reasons", "capability", "knownRuleTypes"),
        ),
        check_rule_support,
    ),
)
