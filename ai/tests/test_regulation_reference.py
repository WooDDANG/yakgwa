"""규제 지식(reference/regulation/)이 스키마, BE 출처 목록과 맞는지 본다(#292, #324).

출처 레코드(ID·주소·관할·형식·언어·기관·원문 스냅샷)의 원본은 BE다(ADR-0011). 레지스트리는
BE 출처 ID로 문서의 성격·영역·관계만 적는다. BE 출처 목록(contracts/source/catalog.json)에 없는
ID를 쓰거나, 근거가 가리키는 출처·저장소 문서가 없거나, 관할이 BE와 다르면 실패한다.
"""

import copy
import json
import re
import unicodedata
from dataclasses import replace
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from checker import tables, triage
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


def surface_key(text: str) -> str:
    """표기를 맞대는 키. NFKC로 폭을 맞추고 소문자로 바꾼 뒤 공백·하이픈·아포스트로피를 지운다."""
    return re.sub(
        r"[\s\-\u2010-\u2015\u2212'\u2019]+", "", unicodedata.normalize("NFKC", text).casefold()
    )


def term_surfaces(term: dict) -> list[str]:
    """용어 하나의 표기 전부. 언어별 이름(labels)과 표기 변형(aliases)이다."""
    labels = [value for value in term["labels"].values() if value]
    return labels + [alias for aliases in term["aliases"].values() for alias in aliases]


def terminology_errors(terminology: dict) -> list[str]:
    """한 표기가 두 표준 범주에 이어지거나 한 용어 안에서 겹치는 곳을 모두 돌려준다."""
    errors: list[str] = []
    categories_by_key: dict[str, set[str]] = {}
    for term in terminology["terms"]:
        keys = [surface_key(surface) for surface in term_surfaces(term)]
        for key in keys:
            categories_by_key.setdefault(key, set()).add(term["category"])
    for key, categories in sorted(categories_by_key.items()):
        if len(categories) > 1:
            surfaces = sorted(
                {
                    surface
                    for term in terminology["terms"]
                    for surface in term_surfaces(term)
                    if surface_key(surface) == key
                }
            )
            errors.append(
                f"표기 {'·'.join(surfaces)}가 두 범주에 이어진다: {', '.join(sorted(categories))}"
            )
    return errors


def alias_evidence_errors(terminology: dict) -> list[str]:
    """표기 변형이 근거 문서에 실제로 적혀 있는지 본다. 근거가 없는 표기는 넣지 않는다."""
    errors: list[str] = []
    for term in terminology["terms"]:
        documents = [
            surface_key((REPO / ev["repoRef"].split("#", 1)[0]).read_text(encoding="utf-8"))
            for ev in term["evidence"]
        ]
        for language, aliases in term["aliases"].items():
            for alias in aliases:
                if not any(surface_key(alias) in document for document in documents):
                    errors.append(f"{term['id']}: {language} 표기 {alias}가 근거 문서에 없다")
    return errors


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


# ---------------------------------------------------------------------------
# 용어집의 표기 변형과 영어 표준 범주(#368)


def japan_terminology(reference) -> dict:
    return reference["jurisdictions"]["JP"]["terminology.json"]


def test_every_term_has_a_standard_category_and_aliases_for_each_language(reference):
    for term in japan_terminology(reference)["terms"]:
        assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", term["category"]), term["id"]
        assert set(term["aliases"]) == {"ja", "en", "ko"}, term["id"]


def test_a_term_without_category_or_aliases_fails_the_schema(reference):
    for field in ("category", "aliases"):
        terminology = copy.deepcopy(japan_terminology(reference))
        del terminology["terms"][0][field]
        assert any(field in e for e in schema_errors("terminology", terminology)), field


def test_a_non_english_category_fails_the_schema(reference):
    terminology = copy.deepcopy(japan_terminology(reference))
    terminology["terms"][0]["category"] = "麻薬"
    assert schema_errors("terminology", terminology) != []


def test_the_japan_terminology_has_no_surface_in_two_categories(reference):
    assert terminology_errors(japan_terminology(reference)) == []


def test_a_surface_joined_to_two_categories_fails(reference):
    terminology = copy.deepcopy(japan_terminology(reference))
    narcotics = next(t for t in terminology["terms"] if t["id"] == "narcotics")
    narcotics["aliases"]["ja"].append("向精神薬")  # 다른 범주(psychotropic)의 표기
    assert terminology_errors(terminology) == [
        "표기 向精神薬가 두 범주에 이어진다: narcotic, psychotropic"
    ]


def test_a_surface_that_differs_only_in_width_or_case_counts_as_the_same(reference):
    terminology = copy.deepcopy(japan_terminology(reference))
    narcotics = next(t for t in terminology["terms"] if t["id"] == "narcotics")
    narcotics["aliases"]["en"].append("PSYCHOTROPICS")
    assert len(terminology_errors(terminology)) == 1


def test_every_alias_is_written_in_its_evidence_documents(reference):
    assert alias_evidence_errors(japan_terminology(reference)) == []


def test_an_alias_missing_from_the_evidence_documents_fails(reference):
    terminology = copy.deepcopy(japan_terminology(reference))
    terminology["terms"][0]["aliases"]["en"].append("no such wording anywhere")
    assert alias_evidence_errors(terminology) == [
        f"{terminology['terms'][0]['id']}: en 표기 no such wording anywhere가 근거 문서에 없다"
    ]


# 코드의 안전장치에 정규식·딕셔너리로 흩어진 규제 용어. 용어집에 없으면 테스트가 알려 준다.
# 아래는 근거를 저장소 조사에서 찾지 못해 아직 용어집에 넣지 못한 표기다. 근거를 찾아 용어집에
# 넣으면 이 목록에서 지운다(test_unsourced_exemptions_are_still_missing이 알려 준다).
UNSOURCED_CODE_SURFACES = {
    "覚せい剤",  # 覚醒剤의 옛 표기(triage.rule_terms가 바꿔 읽음). 저장소 조사에 없다.
    "stimulant",  # 覚醒剤의 영어 대응어를 저장소에서 확인하지 못했다.
    "marijuana",
    "forbid",
    "ban",
    "bans",
    "banned",
    "illegal",
    "punish",
    "penalt",
    "承認",
    "승인",
    "できません",
    "できない",
    "認められません",
    "認められない",
    "불가",
    "할 수 없",
    "not allowed",
    "not be allowed",
    "not permitted",
    "not be permitted",
}
# 성분명은 용어집이 아니라 INN 표(#367)의 일이다.
INGREDIENT_CODE_SURFACES = {"エフェドリン", "에페드린", "ephedrine"}
# triage._RULE_TERMS의 key가 가리키는 표준 범주. 규제 대상이 아닌 key("not banned")는 뺀다.
CODE_KEY_CATEGORY = {
    "ban": "prohibition",
    "cannot": "not-allowed",
    "punished": "penalty",
    "permit": "permission",
    "approval": "approval",
    "stimulant raw material": "stimulant-raw-material",
    "stimulant": "stimulant",
    "narcotic": "narcotic",
    "psychotropic": "psychotropic",
    "cannabis": "cannabis",
}
# 정규식 밖에서 코드가 따로 읽는 표기(범주, 표기)
EXTRA_CODE_SURFACES = [("stimulant", "覚せい剤")]


def _top_level_branches(pattern: str) -> list[str]:
    branches, depth, current = [], 0, ""
    for char in pattern:
        depth += char == "("
        depth -= char == ")"
        if char == "|" and depth == 0:
            branches.append(current)
            current = ""
        else:
            current += char
    return branches + [current]


def _expand(branch: str) -> list[str]:
    """`(?:a|b)`와 `(?:a)?` 묶음을 갈래마다 펼친다. 앞을 내다보는 `(?!...)`는 뺀다."""
    branch = re.sub(r"\(\?[!=][^)]*\)", "", branch)
    group = re.search(r"\(\?:([^()]*)\)(\?)?", branch)
    if not group:
        return [branch]
    options = group.group(1).split("|") + ([""] if group.group(2) else [])
    return [
        expanded
        for option in options
        for expanded in _expand(branch[: group.start()] + option + branch[group.end() :])
    ]


def literal_surfaces(pattern: str) -> list[str]:
    """정규식에서 글자 그대로의 표기를 뽑는다(`stimulants?` → stimulant, `(?:be )?` → 두 형태)."""
    surfaces = []
    for branch in _top_level_branches(pattern):
        for expanded in _expand(branch):
            text = re.sub(r"\\b|\\w\*|\\s\*", "", expanded)
            text = re.sub(r".\?", "", text)  # 있어도 없어도 되는 글자는 뺀 형태로 본다
            text = text.replace("\\s", " ").strip()
            if text and text not in surfaces:
                surfaces.append(text)
    return surfaces


def category_surfaces(terminology: dict) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for term in terminology["terms"]:
        result.setdefault(term["category"], set()).update(
            surface_key(surface) for surface in term_surfaces(term)
        )
    return result


def covered(surface: str, keys: set[str]) -> bool:
    """표기가 용어집에 있거나, 용어집 표기의 앞부분(`향정신` → 향정신약)이다."""
    key = surface_key(surface)
    return any(known.startswith(key) for known in keys)


def code_surfaces() -> list[tuple[str, str, str]]:
    """(출처, 범주, 표기) 목록: triage._RULE_TERMS, tables.CATEGORIES, 따로 읽는 옛 표기."""
    found = []
    for key, pattern in triage._RULE_TERMS:
        category = CODE_KEY_CATEGORY.get(key)
        if category:
            found += [(f"triage:{key}", category, s) for s in literal_surfaces(pattern.pattern)]
    for code, name in tables.CATEGORIES.items():
        found.append((f"tables:{code}", name.replace(" ", "-"), name))
    found += [("triage:옛 표기", category, surface) for category, surface in EXTRA_CODE_SURFACES]
    return found


def test_literal_surfaces_expands_the_code_patterns():
    assert literal_surfaces(r"覚醒剤原料|각성제\s*원료|stimulants? raw materials?") == [
        "覚醒剤原料",
        "각성제원료",
        "stimulant raw material",
    ]
    assert literal_surfaces(r"\bnot (?:be )?(?:allowed|permitted)\b") == [
        "not be allowed",
        "not be permitted",
        "not allowed",
        "not permitted",
    ]
    assert literal_surfaces(r"禁止|금지|prohibit\w*|\bban(?:s|ned)?\b|illegal") == [
        "禁止",
        "금지",
        "prohibit",
        "bans",
        "banned",
        "ban",
        "illegal",
    ]


def test_every_regulatory_term_in_the_code_safeguards_is_in_the_terminology(reference):
    by_category = category_surfaces(japan_terminology(reference))
    exempt = {surface_key(s) for s in UNSOURCED_CODE_SURFACES | INGREDIENT_CODE_SURFACES}
    missing = [
        f"{origin}: {surface} → {category}"
        for origin, category, surface in code_surfaces()
        if surface_key(surface) not in exempt
        and not covered(surface, by_category.get(category, set()))
    ]
    assert missing == [], "용어집에 없는 코드의 규제 용어"


def test_a_code_term_missing_from_the_terminology_is_reported(reference):
    terminology = copy.deepcopy(japan_terminology(reference))
    terminology["terms"] = [t for t in terminology["terms"] if t["category"] != "cannabis"]
    by_category = category_surfaces(terminology)
    missing = {
        surface
        for _, category, surface in code_surfaces()
        if category == "cannabis" and not covered(surface, by_category.get(category, set()))
    }
    assert {"大麻", "대마", "cannabis"} <= missing


def test_every_unsourced_exemption_is_still_used_by_the_code():
    in_code = {surface_key(surface) for _, _, surface in code_surfaces()}
    stale = sorted(s for s in UNSOURCED_CODE_SURFACES if surface_key(s) not in in_code)
    assert stale == [], "코드에서 사라진 표기는 면제 목록에서 지운다"


def test_unsourced_exemptions_are_still_missing_from_the_terminology(reference):
    known = {k for keys in category_surfaces(japan_terminology(reference)).values() for k in keys}
    already = sorted(s for s in UNSOURCED_CODE_SURFACES if surface_key(s) in known)
    assert already == [], "용어집에 들어온 표기는 면제 목록에서 지운다"
