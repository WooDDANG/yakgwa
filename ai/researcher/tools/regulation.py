"""규제 지식 도구(`reference/regulation/`): 나라별 규제 맥락과 관련 출처 후보."""

from __future__ import annotations

from urllib.parse import urlsplit

from researcher.tools._common import (
    AREAS,
    SOURCE_ID_SCHEMA,
    Tool,
    array,
    evidence_refs,
    obj,
    review,
)
from researcher.tools.context import JURISDICTION, ResearchContext, ToolError

MAX_RELATED = 30


def get_regulatory_context(ctx: ResearchContext, args: dict) -> dict:
    jurisdiction, area = args["jurisdiction"], args.get("area")
    profile = ctx.knowledge(jurisdiction, "profile")
    authorities = ctx.knowledge(jurisdiction, "authorities")["authorities"]
    terms = ctx.knowledge(jurisdiction, "terminology")["terms"]

    def wanted(areas: list[str]) -> bool:
        return area is None or area in areas

    return {
        "jurisdiction": jurisdiction,
        "names": profile["names"],
        "scope": profile["scope"],
        "regulatoryAreas": [
            {
                "area": item["area"],
                "description": item["description"],
                "authorityIds": item["authorityIds"],
                "primarySourceIds": item["primarySourceIds"],
                "evidence": evidence_refs(item.get("evidence")),
            }
            for item in profile["regulatoryAreas"]
            if wanted([item["area"]])
        ],
        "authorities": [
            {
                "id": item["id"],
                "names": item["names"],
                "areas": item["areas"],
                "responsibilities": [
                    {"area": r["area"], "summary": r["summary"]}
                    for r in item.get("responsibilities", [])
                    if wanted([r["area"]])
                ],
                **review(item),
            }
            for item in authorities
            if wanted(item["areas"])
        ],
        "terms": [
            {
                "id": item["id"],
                "labels": item["labels"],
                "area": item["area"],
                "listCode": item.get("listCode"),
                "definition": item["definition"],
                "evidence": evidence_refs(item.get("evidence")),
                **review(item),
            }
            for item in terms
            if wanted([item["area"]])
        ],
    }


def find_related_sources(ctx: ResearchContext, args: dict) -> dict:
    registry = ctx.registry()
    source_id, area = args.get("sourceId"), args.get("area")
    jurisdiction = args.get("jurisdiction")
    if source_id is not None and source_id not in registry:
        raise ToolError(
            "UNKNOWN_SOURCE",
            f"출처 레지스트리에 없는 출처다: {source_id}",
            {"known": sorted(registry)},
        )
    found: dict[str, dict] = {}

    def add(target_id: str, relation: dict) -> None:
        if target_id != source_id and target_id in registry:
            found.setdefault(target_id, {"relations": []})["relations"].append(relation)

    if source_id is not None:
        for rel in registry[source_id].get("relations", []):
            add(
                rel["target"],
                {"type": rel["type"], "direction": "OUTGOING", "note": rel.get("note")},
            )
        for other in registry.values():
            for rel in other.get("relations", []):
                if rel["target"] == source_id:
                    add(
                        other["id"],
                        {"type": rel["type"], "direction": "INCOMING", "note": rel.get("note")},
                    )
    if area is not None:
        for other in registry.values():
            if area in other["areas"]:
                add(other["id"], {"type": "SAME_AREA", "direction": "NONE", "note": None})

    candidates, excluded = [], []
    for target_id, hit in found.items():
        entry = registry[target_id]
        if jurisdiction is not None and entry["jurisdiction"] != jurisdiction:
            continue
        host = (urlsplit(entry["url"]).hostname or "").lower()
        if host not in ctx.web.allowed_hosts:
            excluded.append({"id": target_id, "url": entry["url"], "reason": "HOST_NOT_ALLOWED"})
            continue
        candidates.append(
            {
                "id": target_id,
                "title": entry["title"],
                "jurisdiction": entry["jurisdiction"],
                "url": entry["url"],
                "documentType": entry["documentType"],
                "areas": entry["areas"],
                "basis": entry["basis"],
                "relations": hit["relations"],
                **review(entry),
            }
        )
    # 관계로 이어진 후보를 먼저, 같은 영역만 겹친 후보를 뒤에 둔다
    candidates.sort(key=lambda c: (all(r["type"] == "SAME_AREA" for r in c["relations"]), c["id"]))
    return {
        "candidates": candidates[:MAX_RELATED],
        "excluded": excluded,
        "truncated": len(candidates) > MAX_RELATED,
    }


TOOLS = (
    Tool(
        "get_regulatory_context",
        "나라(와 규제 영역)의 검토된 규제 지식: 규제 영역, 담당 기관, 규제 용어. 검토가 필요한 항목은"
        " needsHumanReview로 표시한다.",
        obj(
            {
                "jurisdiction": {"type": "string", "pattern": JURISDICTION},
                "area": {"enum": AREAS},
            },
            ("jurisdiction",),
        ),
        obj(
            {
                "jurisdiction": {"type": "string"},
                "names": {"type": "object"},
                "scope": {"type": "object"},
                "regulatoryAreas": array({"type": "object"}),
                "authorities": array({"type": "object"}),
                "terms": array({"type": "object"}),
            },
            ("jurisdiction", "names", "scope", "regulatoryAreas", "authorities", "terms"),
        ),
        get_regulatory_context,
    ),
    Tool(
        "find_related_sources",
        "출처 레지스트리의 관계(RELATED·CITES·IMPLEMENTS·SUPERSEDES)와 같은 규제 영역으로 관련 출처 후보를"
        " 찾는다. 공식 host allowlist 밖의 출처는 excluded로 뺀다.",
        obj(
            {
                "sourceId": SOURCE_ID_SCHEMA,
                "area": {"enum": AREAS},
                "jurisdiction": {"type": "string", "pattern": JURISDICTION},
            },
            anyOf=[{"required": ["sourceId"]}, {"required": ["area"]}],
        ),
        obj(
            {
                "candidates": array({"type": "object", "required": ["id", "url", "basis"]}),
                "excluded": array({"type": "object"}),
                "truncated": {"type": "boolean"},
            },
            ("candidates", "excluded", "truncated"),
        ),
        find_related_sources,
    ),
)
