"""연구 에이전트의 읽기 전용 도구(#293, 설계서 §8.3).

연구 루프(#294)가 모델의 도구 요청을 `call_tool(context, name, arguments)`로 넘기면, 입력을 도구의
입력 계약(JSON Schema)으로 검사하고 도구를 실행해 출력 계약에 맞는 결과를 돌려준다. 모델에게 보여 줄
도구 목록은 `tool_specs()`다.

- `get_regulatory_context`: 나라(·영역) → 규제 영역, 기관, 용어(`reference/regulation/`)
- `get_document`: 출처 ID(·원문 해시·위치) → 원문 줄·표 행과 해시(원문 스냅샷 저장소)
- `find_related_sources`: 출처 ID나 영역 → 관련 출처 후보(출처 레지스트리의 관계)
- `compare_snapshots`: 출처 ID, 이전·지금 원문 해시 → 줄·표 행 차이(원문 스냅샷 저장소)
- `search_policy_rules`: 성분·규칙 유형 등 → 현행 규정(기준 커밋의 `data/policies/`)
- `resolve_substance`: 원문 성분명 → 확정 INN 또는 후보(기준 커밋의 정책 원본, 공식 표 행 별명)
- `check_rule_support`: 규칙 유형·적용 대상·파라미터 → 지원 여부와 이유(기준 커밋의 capability 목록)
- `simulate_assessment`: 합성 입력, 후보 규정 → 기준·후보 판정 비교(주입한 격리 판정 실행기,
  보통 `patcher.simulation.RepoSimulator`: 실제 BE 판단 엔진을 MySQL 없이 샌드박스에서 돌린다, #323)
- `fetch_official_document`: URL → 공식 문서 본문(공식 host allowlist 안의 웹, 저장하지 않음)

모든 도구는 읽기만 한다. 파일·DB·Git에 쓰지 않고, 웹 조회는 `researcher.web`의 제약(HTTPS, host
allowlist, 리다이렉트 검증, 크기 제한, 사설 주소 차단)을 거친다. 기준 커밋·저장소 위치·allowlist는
연구 루프가 `ResearchContext`로 정하며 모델이 도구 인자로 바꿀 수 없다. 출력은 도구마다 크기 한도가
있고, 원문 본문은 `external: true`로 표시한 외부 데이터다.

`submit_proposal`·`escalate`(설계서 §8.3)는 연구 루프의 종료 동작이라 #294가 만든다.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit

import httpx
from bs4 import BeautifulSoup
from jsonschema import Draft202012Validator

from checker.config import Source, SourceRecord, load_catalog
from checker.diff import line_diff
from checker.extract import pdf_blocks
from checker.normalize import normalize_line
from checker.rowdiff import diff_rows
from checker.source_directory import SourceDirectory, default_directory
from checker.store import SnapshotStore, SnapshotVersion
from checker.tables import term_key
from patcher.delta_v2 import locate, text_at
from patcher.runner import SimulationError, repo_snapshot
from patcher.target import REPO
from researcher.web import WebAccessError, WebPolicy, fetch_document, make_client

REFERENCE_ROOT = REPO / "reference" / "regulation"
SNAPSHOT_ROOT = REPO / "data" / "snapshots"
POLICY_DIR = "data/policies"
CAPABILITIES_REF = "contracts/capabilities/rule-types.json"

# 출력 크기 한도
MAX_LINES = 200  # get_document·fetch_official_document가 한 번에 돌려주는 줄
MAX_LINE_CHARS = 1_000  # 줄 하나의 글자 수
MAX_ROWS = 20  # get_document가 한 번에 돌려주는 표 행
MAX_VERSIONS = 20
MAX_HUNKS = 40
MAX_ROW_CHANGES = 40
MAX_RULES = 40
MAX_CANDIDATES = 10
MAX_RELATED = 30
MAX_OUTPUT_CHARS = 80_000  # 도구 결과 하나(JSON) 전체

SHA256 = r"^[0-9a-f]{64}$"
SOURCE_ID = r"^[a-z0-9]+(-[a-z0-9]+)*$"
JURISDICTION = r"^[A-Z]{2}$"
COMMIT = re.compile(r"^[0-9a-f]{40}$")
REGULATION_PATH = r"^data/policies/regulations/[A-Z]{2}/[a-z0-9]+(-[a-z0-9]+)*\.json$"
AREAS = ["CUSTOMS", "PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"]
TARGET_TYPES = ["ALL", "INGREDIENTS", "MEDICATION_CLASS", "DESTINATION_CLASS"]


class ToolError(Exception):
    """도구가 요청을 처리하지 않았다. code는 고정 값, message는 사람이 읽는 이유다."""

    def __init__(self, code: str, message: str, detail: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}


class AssessmentSimulator(Protocol):
    """합성 입력을 실제 판정 엔진으로 판정한다(격리된 실행, 개인정보 없음).

    files는 기준 커밋의 정책 원본 사본({저장소 기준 경로: 내용}), fixtures는 검사를 통과한 합성 입력이다.
    입력마다 {"fixtureId", "verdict", ...} 하나를 같은 순서로 돌려준다. 실행 자체를 하지 못하면
    `patcher.runner.SimulationError`를 던진다(도구는 UNAVAILABLE로 돌려준다).
    """

    def simulate(self, files: dict[str, bytes], fixtures: list[dict]) -> list[dict]: ...


def official_hosts(catalog: dict[str, SourceRecord] | None = None) -> frozenset[str]:
    """기존 공식 출처 host: BE 출처 목록에서 관할이 있는(나라별) 출처의 주소 host(#271 결정 6, ADR-0011).

    관할이 없는 국제 참조 자료(INCB, WCO 등)는 나라의 공식 출처가 아니므로 넣지 않는다.
    """
    records = (catalog if catalog is not None else load_catalog()).values()
    urls = [r.url for r in records if r.jurisdiction is not None]
    return frozenset((urlsplit(url).hostname or "").lower() for url in urls) - {""}


@dataclass
class ResearchContext:
    """도구가 읽을 수 있는 범위. 연구 루프가 실행마다 하나 만들며 모델은 바꾸지 못한다."""

    base_commit: str  # 현행 규정을 읽을 기준 커밋(40자리 SHA)
    repo_root: Path = REPO
    reference_root: Path = REFERENCE_ROOT
    store: SnapshotStore = field(default_factory=lambda: SnapshotStore(SNAPSHOT_ROOT))
    sources: SourceDirectory = field(default_factory=default_directory)  # 출처 directory
    web: WebPolicy | None = None  # 없으면 official_hosts()로 만든다
    http_client: httpx.Client | None = None
    simulator: AssessmentSimulator | None = None

    def __post_init__(self) -> None:
        if not COMMIT.match(self.base_commit):
            raise ValueError(f"기준 커밋은 40자리 커밋 SHA여야 한다: {self.base_commit!r}")
        if self.web is None:
            self.web = WebPolicy.of(official_hosts(self.catalog))

    @property
    def catalog(self) -> dict[str, SourceRecord]:
        """BE 출처 목록."""
        return self.sources.records()

    @property
    def checker_sources(self) -> list[Source]:
        """원문 스냅샷을 모으는 점검기 출처."""
        return self.sources.collected()

    # ---- 기준 커밋(현행 규정) ----

    @cached_property
    def base_files(self) -> dict[str, bytes]:
        """기준 커밋의 정책 원본과 capability 목록. 작업 트리는 보지 않는다."""
        try:
            return repo_snapshot(self.repo_root, self.base_commit, (POLICY_DIR, CAPABILITIES_REF))
        except Exception as exc:  # git 실패(커밋 없음 등)
            raise ToolError(
                "BASE_COMMIT_NOT_FOUND", f"기준 커밋 {self.base_commit}을 읽지 못했다"
            ) from exc

    def base_json(self, path: str) -> dict | None:
        content = self.base_files.get(path)
        return json.loads(content) if content is not None else None

    # ---- 규제 지식(reference/regulation) ----

    def jurisdictions(self) -> list[str]:
        folder = self.reference_root / "jurisdictions"
        return sorted(
            p.name for p in folder.iterdir() if p.is_dir() and re.match(JURISDICTION, p.name)
        )

    def knowledge(self, jurisdiction: str, name: str) -> dict:
        # 나라 코드는 실제 폴더 목록과 맞춰 본 뒤에만 경로로 쓴다(경로 밖으로 나가지 않는다)
        if jurisdiction not in self.jurisdictions():
            raise ToolError(
                "UNKNOWN_JURISDICTION",
                f"규제 지식이 없는 나라다: {jurisdiction}",
                {"known": self.jurisdictions()},
            )
        file = self.reference_root / "jurisdictions" / jurisdiction / f"{name}.json"
        return json.loads(file.read_text(encoding="utf-8"))

    def registry(self) -> dict[str, dict]:
        """나라별 출처 레지스트리의 출처 전체(ID → 항목).

        레지스트리는 BE 출처 ID로 문서의 성격·영역·관계만 적는다. 관할·주소·언어·기관과 근거 등급은
        BE 출처 레코드에서 더한다(ADR-0011). 근거 등급은 원문 스냅샷이 있으면 승인된 근거다.
        """
        found = {}
        for jurisdiction in self.jurisdictions():
            for item in self.knowledge(jurisdiction, "sources")["sources"]:
                record = self.catalog.get(item["id"])
                if record is None:
                    raise ToolError("UNKNOWN_SOURCE", f"BE 출처 목록에 없는 출처다: {item['id']}")
                found[item["id"]] = {
                    **item,
                    "jurisdiction": record.jurisdiction,
                    "url": record.url,
                    "language": record.language,
                    "publisher": record.authority,
                    "basis": "APPROVED_POLICY_SOURCE" if record.approved else "REFERENCE_ONLY",
                }
        return found

    # ---- 원문 스냅샷 ----

    def checker_source(self, source_id: str) -> Source:
        """출처 ID → 원문 스냅샷을 모으는 점검기 출처. 예전 점검기 출처 ID도 지금 ID의 출처가 된다."""
        entry = self.sources.resolve(source_id)
        if entry is not None and entry.collection is not None:
            return entry.collection
        raise ToolError(
            "UNKNOWN_SOURCE",
            f"원문 스냅샷을 모으는 공식 출처가 아니다: {source_id}",
            {"checkerSourceIds": sorted(s.id for s in self.checker_sources)},
        )

    def version(self, source_id: str, raw_sha256: str | None) -> tuple[SnapshotVersion, dict]:
        """원문 스냅샷 한 버전과 그 버전의 정보(해시, 시각, 지금 판인지)."""
        versions = self.store.versions(source_id)
        if not versions:
            raise ToolError("SNAPSHOT_NOT_FOUND", f"{source_id}의 원문 스냅샷이 없다")
        wanted = raw_sha256 or versions[-1]["rawSha256"]
        info = next((v for v in reversed(versions) if v["rawSha256"] == wanted), None)
        found = self.store.find_version(source_id, wanted) if info else None
        if found is None:
            raise ToolError(
                "SNAPSHOT_NOT_FOUND",
                f"{source_id}에 원문 해시 {wanted[:12]}인 스냅샷이 없다",
                {"versions": versions[-MAX_VERSIONS:]},
            )
        return found, info


# ---------------------------------------------------------------------------
# 공용 출력 조각


def _clip(text: str) -> str:
    return text if len(text) <= MAX_LINE_CHARS else text[:MAX_LINE_CHARS] + "…"


def _numbered(lines: list[str], start: int, limit: int) -> tuple[list[dict], bool]:
    """1부터 세는 줄 번호와 줄. start부터 limit줄, 뒤에 더 있으면 truncated."""
    chosen = lines[start - 1 : start - 1 + limit]
    return [{"n": start + i, "text": _clip(t)} for i, t in enumerate(chosen)], (
        start - 1 + limit < len(lines)
    )


def _evidence_refs(evidence: list[dict] | None) -> list[dict]:
    return [{"sourceId": e["sourceId"], "locator": e["locator"]} for e in evidence or []]


def _review(item: dict) -> dict:
    review = item.get("review") or {}
    return {
        "needsHumanReview": bool(review.get("needsHumanReview")),
        "reviewNotes": list(review.get("notes", [])),
    }


LINE_ITEM = {
    "type": "object",
    "required": ["n", "text"],
    "additionalProperties": False,
    "properties": {"n": {"type": "integer", "minimum": 1}, "text": {"type": "string"}},
}


def _array(items: dict, max_items: int | None = None) -> dict:
    schema = {"type": "array", "items": items}
    if max_items is not None:
        schema["maxItems"] = max_items
    return schema


STRINGS = {"type": "array", "items": {"type": "string"}}


# ---------------------------------------------------------------------------
# 도구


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
                "evidence": _evidence_refs(item.get("evidence")),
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
                **_review(item),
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
                "evidence": _evidence_refs(item.get("evidence")),
                **_review(item),
            }
            for item in terms
            if wanted([item["area"]])
        ],
    }


def get_document(ctx: ResearchContext, args: dict) -> dict:
    source = ctx.checker_source(args["sourceId"])
    version, info = ctx.version(source.id, args.get("rawSha256"))
    locator = args.get("locator")
    if args.get("excerpt") is not None:
        locator = locate(version, args["excerpt"])
        if locator is None:
            raise ToolError("EXCERPT_NOT_FOUND", "발췌를 이 원문 스냅샷에서 찾지 못했다")
    out = {
        "sourceId": source.id,
        "url": source.url,
        "rawSha256": info["rawSha256"],
        "capturedAt": info["capturedAt"],
        "latest": info["latest"],
        "totalLines": len(version.lines),
        "rowCount": len(version.rows or []),
        "locator": locator,
        "lines": [],
        "rows": [],
        "truncated": False,
        "external": True,
    }
    if locator and locator.startswith("row:"):
        key = locator.removeprefix("row:")
        rows = [row for row in version.rows or [] if row.get("key") == key]
        if not rows:
            raise ToolError("LOCATOR_NOT_FOUND", f"원문 스냅샷에 위치 {locator!r}가 없다")
        out["rows"] = rows[:MAX_ROWS]
        out["truncated"] = len(rows) > MAX_ROWS
        return out
    if locator:
        if text_at(version, locator) is None:
            raise ToolError("LOCATOR_NOT_FOUND", f"원문 스냅샷에 위치 {locator!r}가 없다")
        start, _, end = locator.removeprefix("line:").partition("-")
        start, end = int(start), int(end or start)
        out["lines"], _ = _numbered(version.lines, start, min(end - start + 1, MAX_LINES))
        out["truncated"] = end - start + 1 > MAX_LINES
        return out
    start = args.get("startLine", 1)
    limit = min(args.get("maxLines", MAX_LINES), MAX_LINES)
    out["lines"], out["truncated"] = _numbered(version.lines, start, limit)
    return out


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
                **_review(entry),
            }
        )
    # 관계로 이어진 후보를 먼저, 같은 영역만 겹친 후보를 뒤에 둔다
    candidates.sort(key=lambda c: (all(r["type"] == "SAME_AREA" for r in c["relations"]), c["id"]))
    return {
        "candidates": candidates[:MAX_RELATED],
        "excluded": excluded,
        "truncated": len(candidates) > MAX_RELATED,
    }


def compare_snapshots(ctx: ResearchContext, args: dict) -> dict:
    source = ctx.checker_source(args["sourceId"])
    old, old_info = ctx.version(source.id, args["previousSha256"])
    new, new_info = ctx.version(source.id, args.get("currentSha256"))
    hunks = line_diff(old.lines, new.lines)
    out = {
        "sourceId": source.id,
        "previousSha256": old_info["rawSha256"],
        "currentSha256": new_info["rawSha256"],
        "identical": False,
        "hunkCount": len(hunks),
        "hunks": [
            {
                key: [_clip(t) for t in value] if isinstance(value, list) else value
                for key, value in hunk.items()
            }
            for hunk in hunks[:MAX_HUNKS]
        ],
        "rowChanges": None,
        "truncated": len(hunks) > MAX_HUNKS,
        "external": True,
    }
    if old.rows is not None or new.rows is not None:
        changes = diff_rows(old.rows or [], new.rows or [])
        counts = {kind: len(items) for kind, items in changes.items()}
        budget, items = MAX_ROW_CHANGES, {}
        for kind, values in changes.items():
            items[kind] = values[:budget]
            budget = max(0, budget - len(items[kind]))
        out["rowChanges"] = {"counts": counts, "items": items}
        out["truncated"] = out["truncated"] or sum(counts.values()) > MAX_ROW_CHANGES
    out["identical"] = not hunks and not (
        out["rowChanges"] and any(out["rowChanges"]["counts"].values())
    )
    return out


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
                "evidence": _evidence_refs(data.get("evidence")),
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
    document = ctx.base_json(CAPABILITIES_REF)
    if document is None:
        raise ToolError(
            "CAPABILITIES_NOT_FOUND",
            f"기준 커밋에 판정 엔진 capability 목록({CAPABILITIES_REF})이 없다",
        )
    capabilities = {item["ruleType"]: item for item in document["ruleTypes"]}
    rule_type = args["ruleType"]
    capability = capabilities.get(rule_type)
    out = {
        "ruleType": rule_type,
        "supported": False,
        "reasons": [],
        "capability": None,
        "knownRuleTypes": sorted(capabilities),
    }
    if capability is None:
        out["reasons"].append(f"판정 엔진에 없는 규칙 유형이다: {rule_type}")
        return out
    out["capability"] = {
        "description": capability["description"],
        "acceptedTargets": capability["acceptedTargets"],
        "parameters": capability["parameters"],
        "possibleInputs": capability["possibleInputs"],
    }
    target = args.get("targetType")
    if target is not None and target not in capability["acceptedTargets"]:
        out["reasons"].append(f"target.type {target}은 {rule_type}의 적용 대상 유형이 아니다")
    if "parameters" in args:
        for error in Draft202012Validator(capability["parameters"]).iter_errors(args["parameters"]):
            where = "/".join(map(str, error.absolute_path))
            out["reasons"].append(
                f"parameters{'/' + where if where else ''}가 {rule_type} 형식과 맞지 않는다"
                f"({error.message})"
            )
    missing = [i for i in args.get("requiredInputs", []) if i not in capability["possibleInputs"]]
    if missing:
        out["reasons"].append(
            f"{rule_type}이 요구할 수 없는 입력이다: {', '.join(missing)}"
            " (새 입력은 판정 엔진이 이해한다고 가정하지 않는다)"
        )
    out["supported"] = not out["reasons"]
    return out


def simulate_assessment(ctx: ResearchContext, args: dict) -> dict:
    fixtures, candidates = args["fixtures"], args.get("candidateFiles", [])
    base = ctx.base_files
    known = {
        path.rsplit("/", 1)[-1].removesuffix(".json")
        for path in base
        if path.startswith(f"{POLICY_DIR}/medications/")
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


def _text_lines(content: bytes, content_type: str) -> list[str]:
    if "pdf" in content_type.lower() or content.startswith(b"%PDF"):
        lines = pdf_blocks(content)
    else:
        soup = BeautifulSoup(content, "html.parser")
        for tag in soup(["script", "style", "noscript", "template"]):
            tag.decompose()
        lines = soup.get_text("\n").split("\n")
    return [line for line in (normalize_line(raw) for raw in lines) if line]


def fetch_official_document(ctx: ResearchContext, args: dict) -> dict:
    client = ctx.http_client or make_client()
    try:
        document = fetch_document(client, args["url"], ctx.web)
    except WebAccessError as exc:
        raise ToolError(exc.code, exc.message) from exc
    finally:
        if ctx.http_client is None:
            client.close()
    lines = _text_lines(document.content, document.content_type)
    start = args.get("startLine", 1)
    numbered, truncated = _numbered(lines, start, min(args.get("maxLines", MAX_LINES), MAX_LINES))
    registered = sorted(
        entry["id"]
        for entry in ctx.registry().values()
        if entry["url"] in (document.requested_url, document.final_url)
    )
    return {
        "requestedUrl": document.requested_url,
        "finalUrl": document.final_url,
        "redirects": list(document.redirects),
        "contentType": document.content_type,
        "sha256": document.sha256,
        "bytes": len(document.content),
        # 레지스트리에 없는 문서는 사람이 승인하기 전까지 단독 근거가 될 수 없다(설계서 §8.3)
        "registeredSourceIds": registered,
        "totalLines": len(lines),
        "lines": numbered,
        "truncated": truncated,
        "external": True,
    }


# ---------------------------------------------------------------------------
# 계약과 실행


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    input_schema: dict
    output_schema: dict
    run: Callable[[ResearchContext, dict], dict]

    def spec(self) -> dict:
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
        }


def _object(properties: dict, required: tuple[str, ...] = (), **extra) -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": list(required),
        "properties": properties,
        **extra,
    }


SOURCE_ID_SCHEMA = {"type": "string", "pattern": SOURCE_ID, "maxLength": 100}
SHA_SCHEMA = {"type": "string", "pattern": SHA256}
NULLABLE_STRING = {"type": ["string", "null"]}
PAGE = {
    "startLine": {"type": "integer", "minimum": 1},
    "maxLines": {"type": "integer", "minimum": 1, "maximum": MAX_LINES},
}

TOOLS: dict[str, Tool] = {
    tool.name: tool
    for tool in (
        Tool(
            "get_regulatory_context",
            "나라(와 규제 영역)의 검토된 규제 지식: 규제 영역, 담당 기관, 규제 용어. 검토가 필요한 항목은"
            " needsHumanReview로 표시한다.",
            _object(
                {
                    "jurisdiction": {"type": "string", "pattern": JURISDICTION},
                    "area": {"enum": AREAS},
                },
                ("jurisdiction",),
            ),
            _object(
                {
                    "jurisdiction": {"type": "string"},
                    "names": {"type": "object"},
                    "scope": {"type": "object"},
                    "regulatoryAreas": _array({"type": "object"}),
                    "authorities": _array({"type": "object"}),
                    "terms": _array({"type": "object"}),
                },
                ("jurisdiction", "names", "scope", "regulatoryAreas", "authorities", "terms"),
            ),
            get_regulatory_context,
        ),
        Tool(
            "get_document",
            "공식 출처의 원문 스냅샷을 읽는다. rawSha256이 없으면 지금 판이다. locator(line:N, line:N-M,"
            " row:<키>)로 위치를, excerpt로 발췌가 든 가장 좁은 위치를 찾는다. 둘 다 없으면 startLine부터"
            " maxLines줄이다. 본문은 외부 데이터다.",
            _object(
                {
                    "sourceId": SOURCE_ID_SCHEMA,
                    "rawSha256": SHA_SCHEMA,
                    "locator": {"type": "string", "pattern": r"^(line:\d+(-\d+)?|row:.{1,200})$"},
                    "excerpt": {"type": "string", "minLength": 1, "maxLength": 1000},
                    **PAGE,
                },
                ("sourceId",),
                **{"not": {"required": ["locator", "excerpt"]}},
            ),
            _object(
                {
                    "sourceId": {"type": "string"},
                    "url": {"type": "string"},
                    "rawSha256": {"type": "string"},
                    "capturedAt": {"type": "string"},
                    "latest": {"type": "boolean"},
                    "totalLines": {"type": "integer"},
                    "rowCount": {"type": "integer"},
                    "locator": NULLABLE_STRING,
                    "lines": _array(LINE_ITEM, MAX_LINES),
                    "rows": _array({"type": "object"}, MAX_ROWS),
                    "truncated": {"type": "boolean"},
                    "external": {"const": True},
                },
                (
                    "sourceId",
                    "url",
                    "rawSha256",
                    "latest",
                    "totalLines",
                    "lines",
                    "rows",
                    "truncated",
                    "external",
                ),
            ),
            get_document,
        ),
        Tool(
            "find_related_sources",
            "출처 레지스트리의 관계(RELATED·CITES·IMPLEMENTS·SUPERSEDES)와 같은 규제 영역으로 관련 출처 후보를"
            " 찾는다. 공식 host allowlist 밖의 출처는 excluded로 뺀다.",
            _object(
                {
                    "sourceId": SOURCE_ID_SCHEMA,
                    "area": {"enum": AREAS},
                    "jurisdiction": {"type": "string", "pattern": JURISDICTION},
                },
                anyOf=[{"required": ["sourceId"]}, {"required": ["area"]}],
            ),
            _object(
                {
                    "candidates": _array({"type": "object", "required": ["id", "url", "basis"]}),
                    "excluded": _array({"type": "object"}),
                    "truncated": {"type": "boolean"},
                },
                ("candidates", "excluded", "truncated"),
            ),
            find_related_sources,
        ),
        Tool(
            "compare_snapshots",
            "같은 출처의 두 원문 스냅샷(원문 해시)을 결정론적으로 비교한다: 줄 단위 차이와 표 행 차이."
            " currentSha256이 없으면 지금 판과 비교한다.",
            _object(
                {
                    "sourceId": SOURCE_ID_SCHEMA,
                    "previousSha256": SHA_SCHEMA,
                    "currentSha256": SHA_SCHEMA,
                },
                ("sourceId", "previousSha256"),
            ),
            _object(
                {
                    "sourceId": {"type": "string"},
                    "previousSha256": {"type": "string"},
                    "currentSha256": {"type": "string"},
                    "identical": {"type": "boolean"},
                    "hunkCount": {"type": "integer"},
                    "hunks": _array({"type": "object"}, MAX_HUNKS),
                    "rowChanges": {"type": ["object", "null"]},
                    "truncated": {"type": "boolean"},
                    "external": {"const": True},
                },
                (
                    "sourceId",
                    "previousSha256",
                    "currentSha256",
                    "identical",
                    "hunks",
                    "rowChanges",
                    "truncated",
                ),
            ),
            compare_snapshots,
        ),
        Tool(
            "search_policy_rules",
            "기준 커밋의 정책 원본(data/policies/)에서 현행 규정을 찾는다. 성분군은 성분으로 펼친다."
            " 작업 트리나 다른 커밋은 읽지 않는다.",
            _object(
                {
                    "jurisdiction": {"type": "string", "pattern": JURISDICTION},
                    "regulationId": SOURCE_ID_SCHEMA,
                    "ingredient": {"type": "string", "minLength": 1, "maxLength": 200},
                    "ruleType": {"type": "string", "pattern": r"^[a-z_]{1,60}$"},
                    "targetType": {"enum": TARGET_TYPES},
                }
            ),
            _object(
                {
                    "baseCommit": {"type": "string", "pattern": COMMIT.pattern},
                    "total": {"type": "integer"},
                    "rules": _array(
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
            _object({"name": {"type": "string", "minLength": 1, "maxLength": 200}}, ("name",)),
            _object(
                {
                    "query": {"type": "string"},
                    "normalized": {"type": "string"},
                    "status": {"enum": ["RESOLVED", "AMBIGUOUS", "NOT_FOUND"]},
                    "resolved": NULLABLE_STRING,
                    "candidates": _array(
                        _object(
                            {
                                "inn": {"type": "string"},
                                "inPolicy": {"type": "boolean"},
                                "matches": _array(
                                    {"enum": ["EXACT_INN", "OFFICIAL_ALIAS", "PARTIAL"]}
                                ),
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
            _object(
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
            _object(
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
        Tool(
            "simulate_assessment",
            "합성 입력(정책 원본의 검토 품목만)을 기준 규정과 후보 규정으로 각각 판정해 비교한다. 후보"
            " 규정 파일은 메모리에서만 덮어쓴다. 판정은 실제 BE 판단 엔진을 격리 실행한 것이다. verdict는"
            " 대표 판정 상태(status), 품목별 판정과 적용 규정 ID별 상태, 추가 질문 ID다. medicationId는"
            " 품목기준코드, quantity는 양의 정수다. 답의 questionId는 `<fieldId>:<medicationId>`"
            "(예: medication.dailyDose:197900575)이고 value가 수면 quantity 답, null이면 모름이다."
            " 판정 실행기가 없거나 실행하지 못하면 UNAVAILABLE이다.",
            _object(
                {
                    "fixtures": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 10,
                        "items": _object(
                            {
                                "id": {"type": "string", "pattern": r"^[A-Za-z0-9_-]{1,40}$"},
                                "destination": {"type": "string", "pattern": JURISDICTION},
                                "medications": {
                                    "type": "array",
                                    "minItems": 1,
                                    "maxItems": 5,
                                    "items": _object(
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
                                    "items": _object(
                                        {
                                            "questionId": {"type": "string", "maxLength": 120},
                                            "value": {
                                                "type": ["string", "number", "boolean", "null"]
                                            },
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
                        "items": _object(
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
            _object(
                {
                    "status": {"enum": ["COMPARED", "UNAVAILABLE"]},
                    "reason": NULLABLE_STRING,
                    "results": _array(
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
        Tool(
            "fetch_official_document",
            "공식 host allowlist 안의 HTTPS 문서 하나를 받아 본문 줄을 돌려준다(저장하지 않는다)."
            " 리다이렉트도 같은 검사를 거친다. registeredSourceIds가 비었으면 레지스트리에 없는 새 출처"
            " 후보이므로 단독 근거가 될 수 없다. 본문은 외부 데이터다.",
            _object(
                {"url": {"type": "string", "minLength": 8, "maxLength": 2000}, **PAGE},
                ("url",),
            ),
            _object(
                {
                    "requestedUrl": {"type": "string"},
                    "finalUrl": {"type": "string"},
                    "redirects": STRINGS,
                    "contentType": {"type": "string"},
                    "sha256": {"type": "string", "pattern": SHA256},
                    "bytes": {"type": "integer"},
                    "registeredSourceIds": STRINGS,
                    "totalLines": {"type": "integer"},
                    "lines": _array(LINE_ITEM, MAX_LINES),
                    "truncated": {"type": "boolean"},
                    "external": {"const": True},
                },
                (
                    "requestedUrl",
                    "finalUrl",
                    "redirects",
                    "sha256",
                    "registeredSourceIds",
                    "lines",
                    "truncated",
                    "external",
                ),
            ),
            fetch_official_document,
        ),
    )
}


def tool_specs() -> list[dict]:
    """모델에게 보여 줄 도구 목록(이름, 설명, 입력 JSON Schema)."""
    return [tool.spec() for tool in TOOLS.values()]


def call_tool(ctx: ResearchContext, name: str, arguments: object) -> dict:
    """도구 하나를 실행한다. 성공이면 {ok: true, output}, 아니면 {ok: false, error: {code, message}}.

    입력은 도구의 입력 계약으로 먼저 검사한다. 예외를 밖으로 던지지 않으므로 연구 루프는 결과를
    그대로 모델에게 돌려줄 수 있다.
    """

    def failed(code: str, message: str, detail: dict | None = None) -> dict:
        return {
            "ok": False,
            "tool": name,
            "error": {"code": code, "message": message, "detail": detail or {}},
        }

    tool = TOOLS.get(name)
    if tool is None:
        return failed("UNKNOWN_TOOL", f"없는 도구다: {name}", {"tools": sorted(TOOLS)})
    errors = sorted(
        Draft202012Validator(tool.input_schema).iter_errors(arguments), key=lambda e: e.path
    )
    if errors:
        return failed(
            "INVALID_INPUT",
            "; ".join(
                f"{'/'.join(map(str, e.absolute_path)) or '(입력)'}: {e.message}"
                for e in errors[:5]
            ),
        )
    try:
        output = tool.run(ctx, arguments)
    except ToolError as exc:
        return failed(exc.code, exc.message, exc.detail)
    problems = list(Draft202012Validator(tool.output_schema).iter_errors(output))
    if problems:
        return failed("INVALID_OUTPUT", f"도구 출력이 계약과 맞지 않는다: {problems[0].message}")
    if len(json.dumps(output, ensure_ascii=False)) > MAX_OUTPUT_CHARS:
        return failed("OUTPUT_TOO_LARGE", f"도구 출력이 한도({MAX_OUTPUT_CHARS}자)를 넘었다")
    return {"ok": True, "tool": name, "output": output}
