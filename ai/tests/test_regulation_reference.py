"""규제 지식(reference/regulation/)이 스키마, BE 출처 목록과 맞는지 본다(#292, #324).

출처 레코드(ID·주소·관할·형식·언어·기관·원문 스냅샷)의 원본은 BE다(ADR-0011). 레지스트리는
BE 출처 ID로 문서의 성격·영역·관계만 적는다. BE 출처 목록(contracts/source/catalog.json)에 없는
ID를 쓰거나, 근거가 가리키는 출처·저장소 문서가 없거나, 관할이 BE와 다르면 실패한다.
"""

import copy
import json
from dataclasses import replace
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from checker.config import load_catalog

REPO = Path(__file__).resolve().parents[2]
REFERENCE = REPO / "reference" / "regulation"
SCHEMA_DIR = REFERENCE / "schemas"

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


def evidence_of(item: dict) -> list[dict]:
    return list(item.get("evidence", []))


def registry_errors(reference: dict, catalog: dict) -> list[str]:
    """출처 ID와 근거가 BE 출처 목록·저장소 문서와 어긋나는 곳을 모두 돌려준다."""
    errors: list[str] = []
    international = reference["international"]["references"]
    sources = [
        source
        for files in reference["jurisdictions"].values()
        for source in files["sources.json"]["sources"]
    ]

    # 출처 ID는 국제 자료와 나라별 출처를 통틀어 하나씩이고, 모두 BE 출처 목록에 있어야 한다.
    all_ids = [item["id"] for item in international] + [source["id"] for source in sources]
    for duplicate in sorted({i for i in all_ids if all_ids.count(i) > 1}):
        errors.append(f"출처 ID가 겹친다: {duplicate}")
    for source_id in all_ids:
        if source_id not in catalog:
            errors.append(f"{source_id}: BE 출처 목록에 없는 출처 ID")
    # BE 출처 레코드는 레지스트리에 하나씩 성격·영역을 적는다.
    for source_id in sorted(set(catalog) - set(all_ids)):
        errors.append(f"BE 출처 {source_id}가 레지스트리에 없다")
    known = set(catalog)

    # 국제 자료는 관할이 없는 BE 출처다.
    for item in international:
        record = catalog.get(item["id"])
        if record is not None and record.jurisdiction is not None:
            errors.append(f"{item['id']}: 국제 자료인데 BE 출처의 관할이 {record.jurisdiction}다")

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
            record = catalog.get(source["id"])
            if record is not None and record.jurisdiction != code:
                errors.append(f"{source['id']}: BE 출처의 관할이 폴더 이름과 다르다")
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
def catalog():
    return load_catalog()


def test_the_schemas_are_valid_json_schema():
    assert sorted(SCHEMAS) == [
        "authorities",
        "common",
        "ingredient-names",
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


def test_source_ids_agree_with_the_be_source_catalog(reference, catalog):
    assert registry_errors(reference, catalog) == []


def test_a_be_source_missing_from_the_registry_fails(reference, catalog):
    extra = replace(catalog["ncd-application"], id="jp-new-notice")
    assert registry_errors(reference, {**catalog, "jp-new-notice": extra}) == [
        "BE 출처 jp-new-notice가 레지스트리에 없다"
    ]


def test_a_registry_id_unknown_to_be_fails(reference, catalog):
    catalog = dict(catalog)
    catalog["ncd-application-guidance"] = catalog.pop("ncd-application")
    errors = registry_errors(reference, catalog)
    assert "ncd-application: BE 출처 목록에 없는 출처 ID" in errors
    assert "BE 출처 ncd-application-guidance가 레지스트리에 없다" in errors


def test_the_registry_does_not_repeat_be_owned_fields(reference):
    sources = copy.deepcopy(reference["jurisdictions"]["JP"]["sources.json"])
    sources["sources"][0]["url"] = "https://laws.e-gov.go.jp/law/328AC0000000014"
    assert schema_errors("sources", sources) != []
    international = copy.deepcopy(reference["international"])
    international["references"][0]["publisher"] = "UN"
    assert schema_errors("international-references", international) != []


def test_a_jurisdiction_other_than_be_fails(reference, catalog):
    catalog = {**catalog, "ncd-application": replace(catalog["ncd-application"], jurisdiction="KR")}
    assert registry_errors(reference, catalog) == [
        "ncd-application: BE 출처의 관할이 폴더 이름과 다르다"
    ]


def test_an_international_reference_must_have_no_jurisdiction(reference, catalog):
    catalog = {**catalog, "incb-jpn-2014": replace(catalog["incb-jpn-2014"], jurisdiction="JP")}
    assert registry_errors(reference, catalog) == [
        "incb-jpn-2014: 국제 자료인데 BE 출처의 관할이 JP다"
    ]


def test_evidence_must_point_to_a_registered_source_and_a_repo_document(reference, catalog):
    reference = copy.deepcopy(reference)
    term = reference["jurisdictions"]["JP"]["terminology.json"]["terms"][0]
    term["evidence"][0]["sourceId"] = "jp-unknown"
    term["evidence"][0]["repoRef"] = "docs/research/없는 문서.md"
    errors = registry_errors(reference, catalog)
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
