"""규제 지식(reference/regulation/)이 스키마, 정책 원본의 출처, 점검 목록과 맞는지 본다(#292).

출처 레지스트리는 정책 원본의 승인된 근거(data/policies/sources/)와 점검 목록
(ai/checker/sources.toml)을 ID로 잇는다. 두 목록과 어긋나거나, 근거가 가리키는 출처·저장소
문서가 없거나, 점검 목록에만 있는 출처를 승인된 근거로 올리면 실패한다.
"""

import copy
import json
from dataclasses import replace
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from checker.config import load_sources

REPO = Path(__file__).resolve().parents[2]
REFERENCE = REPO / "reference" / "regulation"
SCHEMA_DIR = REFERENCE / "schemas"
POLICY_SOURCES = REPO / "data" / "policies" / "sources"
CHECKER_SOURCES = REPO / "ai" / "checker" / "sources.toml"

SCHEMAS = {
    path.name.removesuffix(".schema.json"): json.loads(path.read_text(encoding="utf-8"))
    for path in sorted(SCHEMA_DIR.glob("*.schema.json"))
}
SCHEMA_REGISTRY = Registry().with_resources(
    (schema["$id"], Resource.from_contents(schema)) for schema in SCHEMAS.values()
)
# 나라 폴더의 파일 이름 → 스키마 이름
JURISDICTION_FILES = {
    "profile.json": "profile",
    "authorities.json": "authorities",
    "sources.json": "sources",
    "terminology.json": "terminology",
}


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def schema_errors(name: str, data) -> list[str]:
    validator = Draft202012Validator(SCHEMAS[name], registry=SCHEMA_REGISTRY)
    return [
        f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in validator.iter_errors(data)
    ]


def load_reference(root: Path = REFERENCE) -> dict:
    """국제 참조 자료와 나라별 파일 네 개를 읽는다."""
    jurisdictions = {
        folder.name: {name: read(folder / name) for name in JURISDICTION_FILES}
        for folder in sorted((root / "jurisdictions").iterdir())
        if folder.is_dir()
    }
    return {
        "international": read(root / "international" / "references.json"),
        "jurisdictions": jurisdictions,
    }


def load_policy_sources(folder: Path = POLICY_SOURCES) -> dict[str, dict]:
    return {path.stem: read(path) for path in sorted(folder.glob("*.json"))}


def evidence_of(item: dict) -> list[dict]:
    return list(item.get("evidence", []))


def registry_errors(reference: dict, policy_sources: dict, checker_sources: list) -> list[str]:
    """출처 ID와 근거가 정책 원본·점검 목록·저장소 문서와 어긋나는 곳을 모두 돌려준다."""
    errors: list[str] = []
    international = reference["international"]["references"]
    sources = [
        source
        for files in reference["jurisdictions"].values()
        for source in files["sources.json"]["sources"]
    ]

    # 출처 ID는 국제 자료와 나라별 출처를 통틀어 하나씩이다.
    all_ids = [item["id"] for item in international] + [source["id"] for source in sources]
    for duplicate in sorted({i for i in all_ids if all_ids.count(i) > 1}):
        errors.append(f"출처 ID가 겹친다: {duplicate}")
    known = set(all_ids)

    # 정책 원본의 출처는 레지스트리에 정확히 한 번 이어지고, 주소와 기관이 같아야 한다.
    by_policy: dict[str, list[dict]] = {}
    for source in sources:
        if source["policySourceId"] is not None:
            by_policy.setdefault(source["policySourceId"], []).append(source)
    for policy_id in sorted(set(policy_sources) - set(by_policy)):
        errors.append(f"정책 원본 출처 {policy_id}가 레지스트리에 없다")
    for policy_id, linked in sorted(by_policy.items()):
        if policy_id not in policy_sources:
            errors.append(f"{linked[0]['id']}: 정책 원본에 없는 출처 {policy_id}를 가리킨다")
            continue
        if len(linked) > 1:
            errors.append(f"정책 원본 출처 {policy_id}를 여러 항목이 가리킨다")
        policy = policy_sources[policy_id]
        for source in linked:
            if source["id"] != policy_id:
                errors.append(f"{source['id']}: 정책 원본 출처와 ID가 다르다({policy_id})")
            if source["url"] != policy["url"]:
                errors.append(f"{source['id']}: 주소가 정책 원본과 다르다")
            if source["publisher"] != policy["authority"]:
                errors.append(f"{source['id']}: publisher가 정책 원본의 authority와 다르다")

    # 점검 목록의 출처는 레지스트리에 정확히 한 번 이어지고, 주소와 나라가 같아야 한다.
    checker = {item.id: item for item in checker_sources}
    by_checker: dict[str, list[dict]] = {}
    for source in sources:
        for ref in source["collectionRefs"]:
            by_checker.setdefault(ref, []).append(source)
    for checker_id in sorted(set(checker) - set(by_checker)):
        errors.append(f"점검 목록 출처 {checker_id}가 레지스트리에 없다")
    for checker_id, linked in sorted(by_checker.items()):
        if checker_id not in checker:
            errors.append(f"{linked[0]['id']}: 점검 목록에 없는 출처 {checker_id}를 가리킨다")
            continue
        if len(linked) > 1:
            errors.append(f"점검 목록 출처 {checker_id}를 여러 항목이 가리킨다")
        item = checker[checker_id]
        for source in linked:
            if source["url"] != item.url:
                errors.append(f"{source['id']}: 주소가 점검 목록 {checker_id}와 다르다")
            if source["jurisdiction"] != item.country:
                errors.append(f"{source['id']}: 관할권이 점검 목록 {checker_id}의 나라와 다르다")
            # 같은 ID가 정책 원본에서 다른 문서를 가리키면 사람이 정리할 때까지 검토 표시를 둔다.
            if checker_id in policy_sources and source["policySourceId"] != checker_id:
                for entry in [source, *by_policy.get(checker_id, [])]:
                    if not entry["review"]["needsHumanReview"]:
                        errors.append(
                            f"{entry['id']}: 점검 목록 {checker_id}와 정책 원본 출처 ID가 같지만 "
                            "다른 문서라 사람 검토 표시가 필요하다"
                        )

    # 점검 목록에만 이어진 출처를 승인된 근거로 올리지 않는다.
    for source in sources:
        approved = source["basis"] == "APPROVED_POLICY_SOURCE"
        if approved != (source["policySourceId"] is not None):
            errors.append(f"{source['id']}: 근거 등급과 정책 원본 연결이 맞지 않는다")

    # 근거·관계가 가리키는 출처와 저장소 문서가 있어야 한다.
    def check_evidence(owner: str, items: list[dict]) -> None:
        for item in items:
            if item["sourceId"] not in known:
                errors.append(f"{owner}: 근거가 없는 출처 {item['sourceId']}를 가리킨다")
            path = REPO / item["repoRef"].split("#", 1)[0]
            if not path.is_file():
                errors.append(f"{owner}: 근거 문서 {item['repoRef']}가 저장소에 없다")

    for item in international:
        check_evidence(item["id"], evidence_of(item))

    for code, files in reference["jurisdictions"].items():
        profile = files["profile.json"]
        authorities = {a["id"]: a for a in files["authorities.json"]["authorities"]}
        own_sources = {s["id"]: s for s in files["sources.json"]["sources"]}
        for name, data in files.items():
            if data["jurisdiction"] != code:
                errors.append(f"{code}/{name}: jurisdiction이 폴더 이름과 다르다")

        for source in own_sources.values():
            if source["jurisdiction"] != code:
                errors.append(f"{source['id']}: jurisdiction이 폴더 이름과 다르다")
            for authority_id in source["authorityIds"]:
                if authority_id not in authorities:
                    errors.append(f"{source['id']}: 없는 기관 {authority_id}")
            check_evidence(source["id"], evidence_of(source))
            for relation in source["relations"]:
                if relation["target"] not in known:
                    errors.append(f"{source['id']}: 관계 대상 {relation['target']}가 없다")
                if relation["target"] == source["id"]:
                    errors.append(f"{source['id']}: 자기 자신과 관계를 맺는다")
                check_evidence(f"{source['id']} → {relation['target']}", relation["evidence"])

        for authority in authorities.values():
            parent = authority["parentAuthorityId"]
            if parent is not None and parent not in authorities:
                errors.append(f"{authority['id']}: 없는 상위 기관 {parent}")
            covered = {r["area"] for r in authority["responsibilities"]}
            if covered != set(authority["areas"]):
                errors.append(f"{authority['id']}: areas와 담당 영역의 근거가 맞지 않는다")
            for responsibility in authority["responsibilities"]:
                check_evidence(authority["id"], responsibility["evidence"])

        for area in profile["regulatoryAreas"]:
            label = f"{code} profile {area['area']}"
            for authority_id in area["authorityIds"]:
                if authority_id not in authorities:
                    errors.append(f"{label}: 없는 기관 {authority_id}")
                elif area["area"] not in authorities[authority_id]["areas"]:
                    errors.append(f"{label}: {authority_id}는 이 영역을 맡지 않는다")
            for source_id in area["primarySourceIds"]:
                if source_id not in own_sources:
                    errors.append(f"{label}: 없는 출처 {source_id}")
                elif area["area"] not in own_sources[source_id]["areas"]:
                    errors.append(f"{label}: 출처 {source_id}는 이 영역을 다루지 않는다")
            check_evidence(label, area["evidence"])
        for principle in profile["principles"]:
            if not (REPO / principle["repoRef"].split("#", 1)[0]).is_file():
                errors.append(f"{code} profile: 근거 문서 {principle['repoRef']}가 저장소에 없다")
        international_ids = {item["id"] for item in international}
        for ref in profile["internationalReferenceIds"]:
            if ref not in international_ids:
                errors.append(f"{code} profile: 없는 국제 자료 {ref}")

        for term in files["terminology.json"]["terms"]:
            check_evidence(f"{code} 용어 {term['id']}", term["evidence"])

    return errors


@pytest.fixture
def reference():
    return load_reference()


@pytest.fixture
def policy_sources():
    return load_policy_sources()


@pytest.fixture
def checker_sources():
    return load_sources(CHECKER_SOURCES)


def test_the_schemas_are_valid_json_schema():
    assert sorted(SCHEMAS) == [
        "authorities",
        "common",
        "international-references",
        "profile",
        "sources",
        "terminology",
    ]
    for schema in SCHEMAS.values():
        Draft202012Validator.check_schema(schema)


def test_every_reference_file_matches_its_schema(reference):
    assert reference["jurisdictions"], "나라 폴더가 하나도 없다"
    assert schema_errors("international-references", reference["international"]) == []
    for code, files in reference["jurisdictions"].items():
        for name, schema in JURISDICTION_FILES.items():
            assert schema_errors(schema, files[name]) == [], f"{code}/{name}"


def test_japan_registers_customs_mhlw_and_ncd_with_areas(reference):
    japan = reference["jurisdictions"]["JP"]
    authorities = {a["id"]: a for a in japan["authorities.json"]["authorities"]}
    assert authorities["JP_CUSTOMS"]["areas"] == ["CUSTOMS"]
    assert set(authorities["JP_MHLW"]["areas"]) == {"PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"}
    assert authorities["JP_NCD"]["areas"] == ["CONTROLLED_SUBSTANCE"]
    areas = {a["area"] for a in japan["profile.json"]["regulatoryAreas"]}
    assert areas == {"CUSTOMS", "PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"}


def test_source_ids_agree_with_policy_sources_and_checker_list(
    reference, policy_sources, checker_sources
):
    assert registry_errors(reference, policy_sources, checker_sources) == []


def test_a_policy_source_missing_from_the_registry_fails(
    reference, policy_sources, checker_sources
):
    policy_sources = {**policy_sources, "jp-new-notice": {"authority": "x", "url": "https://x"}}
    assert registry_errors(reference, policy_sources, checker_sources) == [
        "정책 원본 출처 jp-new-notice가 레지스트리에 없다"
    ]


def test_a_renamed_policy_source_fails(reference, policy_sources, checker_sources):
    policy_sources = dict(policy_sources)
    policy_sources["ncd-application-guidance"] = policy_sources.pop("ncd-application")
    errors = registry_errors(reference, policy_sources, checker_sources)
    assert "정책 원본 출처 ncd-application-guidance가 레지스트리에 없다" in errors
    assert "ncd-application: 정책 원본에 없는 출처 ncd-application를 가리킨다" in errors


def test_a_policy_source_with_another_url_fails(reference, policy_sources, checker_sources):
    policy_sources = copy.deepcopy(policy_sources)
    policy_sources["ncd-psychotropics-list"]["url"] = "https://www.ncd.mhlw.go.jp/new.pdf"
    assert registry_errors(reference, policy_sources, checker_sources) == [
        "ncd-psychotropics-list: 주소가 정책 원본과 다르다"
    ]


def test_a_new_checker_source_missing_from_the_registry_fails(
    reference, policy_sources, checker_sources
):
    extra = replace(checker_sources[0], id="jp-new-page", url="https://www.mhlw.go.jp/new.html")
    assert registry_errors(reference, policy_sources, [*checker_sources, extra]) == [
        "점검 목록 출처 jp-new-page가 레지스트리에 없다"
    ]


def test_a_checker_source_with_another_url_fails(reference, policy_sources, checker_sources):
    moved = [
        replace(s, url="https://www.ncd.mhlw.go.jp/en/new.html")
        if s.id == "ncd-application-en"
        else s
        for s in checker_sources
    ]
    assert registry_errors(reference, policy_sources, moved) == [
        "ncd-application: 주소가 점검 목록 ncd-application-en와 다르다"
    ]


def test_an_unknown_collection_ref_fails(reference, policy_sources, checker_sources):
    reference = copy.deepcopy(reference)
    source = reference["jurisdictions"]["JP"]["sources.json"]["sources"][0]
    source["collectionRefs"] = ["jp-missing"]
    errors = registry_errors(reference, policy_sources, checker_sources)
    assert f"{source['id']}: 점검 목록에 없는 출처 jp-missing를 가리킨다" in errors


def test_a_checker_only_source_cannot_be_promoted_to_legal_basis(
    reference, policy_sources, checker_sources
):
    reference = copy.deepcopy(reference)
    sources = reference["jurisdictions"]["JP"]["sources.json"]
    collected = next(s for s in sources["sources"] if s["id"] == "ncd-application-ja")
    collected["basis"] = "APPROVED_POLICY_SOURCE"
    assert schema_errors("sources", sources) != []
    assert "ncd-application-ja: 근거 등급과 정책 원본 연결이 맞지 않는다" in registry_errors(
        reference, policy_sources, checker_sources
    )


def test_a_shared_id_for_different_documents_needs_human_review(
    reference, policy_sources, checker_sources
):
    reference = copy.deepcopy(reference)
    sources = reference["jurisdictions"]["JP"]["sources.json"]["sources"]
    english = next(s for s in sources if s["id"] == "mhlw-personal-import")
    english["review"] = {"needsHumanReview": False, "notes": []}
    assert registry_errors(reference, policy_sources, checker_sources) == [
        "mhlw-personal-import: 점검 목록 mhlw-personal-import와 정책 원본 출처 ID가 같지만 "
        "다른 문서라 사람 검토 표시가 필요하다"
    ]


def test_evidence_must_point_to_a_registered_source_and_a_repo_document(
    reference, policy_sources, checker_sources
):
    reference = copy.deepcopy(reference)
    term = reference["jurisdictions"]["JP"]["terminology.json"]["terms"][0]
    term["evidence"][0]["sourceId"] = "jp-unknown"
    term["evidence"][0]["repoRef"] = "docs/research/없는 문서.md"
    errors = registry_errors(reference, policy_sources, checker_sources)
    assert f"JP 용어 {term['id']}: 근거가 없는 출처 jp-unknown를 가리킨다" in errors
    assert f"JP 용어 {term['id']}: 근거 문서 docs/research/없는 문서.md가 저장소에 없다" in errors


def test_supersedes_requires_a_quoted_original(reference):
    sources = copy.deepcopy(reference["jurisdictions"]["JP"]["sources.json"])
    table = next(s for s in sources["sources"] if s["id"] == "kantoshinetsu-psychotropics-total")
    relation = {
        "type": "SUPERSEDES",
        "target": "ncd-psychotropics-list",
        "evidence": [
            {
                "sourceId": "kantoshinetsu-psychotropics-total",
                "locator": "更新日 2025年2月28日",
                "repoRef": "docs/research/japan-rules/172-psychotropics.md",
            }
        ],
    }
    table["relations"].append(relation)
    assert any("'quote' is a required property" in e for e in schema_errors("sources", sources))

    relation["evidence"][0]["quote"] = "원문에서 대체를 밝힌 문장"
    assert schema_errors("sources", sources) == []
