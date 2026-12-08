"""성분 표기 표(reference/regulation/international/ingredient-names.json)와 점검기 대조(#367).

표는 정책 원본의 모든 성분 INN을 담아야 하고, 한 표기가 두 INN에 이어지면 적재가 실패한다.
점검기는 표로 성분을 INN으로 정규화해 규칙과 대조하고, 표에 없는 표기는 사람 검토로 보낸다.
"""

import copy
import json
import shutil
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from test_compare import LIMITS_ID, LIST_ID, outcome
from test_regulation_reference import REPO, SCHEMA_REGISTRY, SCHEMAS

from checker.compare import compare
from checker.config import load_catalog
from checker.ingredient_names import (
    DEFAULT_PATH,
    load_ingredient_names,
    policy_inns,
)
from checker.rules import load_rules
from checker.tables import parse_psychotropic_limits

POLICIES = REPO / "data" / "policies"


@pytest.fixture(scope="module")
def raw() -> dict:
    return json.loads(DEFAULT_PATH.read_text(encoding="utf-8"))


def write(tmp_path: Path, data: dict) -> Path:
    path = tmp_path / "names.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


def test_the_table_matches_its_schema_and_cites_known_sources(raw):
    validator = Draft202012Validator(SCHEMAS["ingredient-names"], registry=SCHEMA_REGISTRY)
    assert [e.message for e in validator.iter_errors(raw)] == []
    catalog = load_catalog()
    for ingredient in raw["ingredients"]:
        for name in ingredient["names"]:
            for item in name["evidence"]:
                assert item["sourceId"] in catalog, (name["text"], item["sourceId"])
                assert (REPO / item["repoRef"].split("#", 1)[0]).is_file(), item["repoRef"]


def test_the_table_has_every_inn_of_the_policy_source():
    table = load_ingredient_names()
    assert table.missing(policy_inns(POLICIES)) == []


def test_a_missing_inn_fails_the_check_with_a_reason(raw, tmp_path):
    raw = copy.deepcopy(raw)
    raw["ingredients"] = [i for i in raw["ingredients"] if i["inn"] != "phentermine"]
    table = load_ingredient_names(write(tmp_path, raw))
    assert table.missing(policy_inns(POLICIES)) == ["phentermine"]
    with pytest.raises(ValueError, match="phentermine.*표에 없다"):
        table.require(policy_inns(POLICIES))


def test_a_notation_pointing_at_two_inns_fails_to_load(raw, tmp_path):
    raw = copy.deepcopy(raw)
    by_inn = {i["inn"]: i for i in raw["ingredients"]}
    by_inn["codeine"]["names"].append(by_inn["dihydrocodeine"]["names"][0])
    with pytest.raises(ValueError, match="dihydrocodeine.*codeine|codeine.*dihydrocodeine"):
        load_ingredient_names(write(tmp_path, raw))


def test_every_notation_keeps_a_language_and_a_source(raw, tmp_path):
    table = load_ingredient_names()
    assert {"ja", "en", "ko"} <= {n.language for n in table.names("morphine")}
    assert all(n.source_ids for inn in table.inns for n in table.names(inn))
    raw = copy.deepcopy(raw)
    raw["ingredients"][0]["names"][0]["evidence"] = []
    with pytest.raises(ValueError, match="근거"):
        load_ingredient_names(write(tmp_path, raw))


def test_the_inn_itself_must_be_listed_as_an_english_name(raw, tmp_path):
    raw = copy.deepcopy(raw)
    raw["ingredients"][0]["names"] = [
        n for n in raw["ingredients"][0]["names"] if n["language"] != "en"
    ]
    with pytest.raises(ValueError, match="영어"):
        load_ingredient_names(write(tmp_path, raw))


def test_normalizes_notations_of_every_language_to_the_inn():
    table = load_ingredient_names()
    assert table.inn_of("Amphetamine") == "amfetamine"
    assert table.inn_of("Heroin") == "diamorphine"
    assert table.inn_of("モルヒネ") == "morphine"
    assert table.inn_of("모르핀") == "morphine"
    assert table.inn_of("Not A Drug") is None


@pytest.fixture
def policies(tmp_path) -> Path:
    root = tmp_path / "policies"
    shutil.copytree(POLICIES, root)
    return root


def run(sources, edition, pdf, policies, **kwargs):
    limits = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))
    return compare(
        [outcome(sources, LIST_ID, edition("2024-12")), outcome(sources, LIMITS_ID, limits)],
        sources,
        load_rules(policies, **kwargs),
        "2026-12-08T00:00:00Z",
    )


def test_the_five_repeating_reviews_disappear(sources, edition, pdf, policies):
    result = run(sources, edition, pdf, policies)
    assert result.needs_review == []
    assert result.changes == []


def test_the_phentermine_row_is_read_without_the_column_heading(pdf):
    """원인 확인: 수량 표의 단 머리글 "Schedule III"이 Phentermine 앞에 붙어 읽혔다."""
    rows = {r["key"]: r for r in parse_psychotropic_limits(pdf("ncd_psychotropic_limits")).rows}
    assert rows["phentermine"]["name"] == "Phentermine"
    assert rows["halazepam"]["name"] == "Halazepam"
    assert "scheduleiiiphentermine" not in rows


def test_without_aliases_the_four_rules_are_not_found(
    raw, sources, edition, pdf, policies, tmp_path
):
    """원인 확인: 표의 표기(Amphetamine, Heroin...)와 INN 이름(amfetamine, diamorphine...)이 다르다.

    별칭 없이 INN만 담은 표로 대조하면 다시 NOT_IN_SOURCE가 된다.
    """
    raw = copy.deepcopy(raw)
    for ingredient in raw["ingredients"]:
        ingredient["names"] = [n for n in ingredient["names"] if n["text"] == ingredient["inn"]]
    result = run(sources, edition, pdf, policies, names=load_ingredient_names(write(tmp_path, raw)))
    not_found = {r["rule_id"] for r in result.needs_review if r["reason"] == "NOT_IN_SOURCE"}
    assert {
        "jp-prohibited:amfetamine",
        "jp-prohibited:dexamfetamine",
        "jp-prohibited:metamfetamine",
        "jp-prohibited:diamorphine",
    } <= not_found


def test_an_inn_missing_from_the_table_goes_to_human_review_with_a_reason(
    raw, sources, edition, pdf, policies, tmp_path
):
    raw = copy.deepcopy(raw)
    raw["ingredients"] = [i for i in raw["ingredients"] if i["inn"] != "zolpidem"]
    names = load_ingredient_names(write(tmp_path, raw))
    result = run(sources, edition, pdf, policies, names=names)
    (item,) = [
        r for r in result.needs_review if r["rule_id"] == "jp-psychotropic-zolpidem:zolpidem"
    ]
    assert item["reason"] == "INN_NOT_IN_TABLE"
    assert "zolpidem" in item["note"]


def test_a_new_row_with_an_unknown_notation_goes_to_human_review(sources, edition, pdf, policies):
    old, new = edition("2023-08"), edition("2024-12")
    from checker.rowdiff import diff_rows

    diff = diff_rows(old.rows, new.rows)
    limits = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))
    result = compare(
        [outcome(sources, LIST_ID, new, diff), outcome(sources, LIMITS_ID, limits)],
        sources,
        load_rules(policies),
        "2026-12-08T00:00:00Z",
    )
    unknown = [r for r in result.needs_review if r["reason"] == "NOTATION_NOT_IN_TABLE"]
    assert unknown and all("표기" in r["note"] for r in unknown)
    assert not [c for c in result.changes if c["op"] == "ADD"]


def test_a_new_row_whose_notations_name_two_inns_goes_to_human_review(
    raw, sources, edition, pdf, policies, tmp_path
):
    """한 행의 표기가 서로 다른 INN 둘에 이어지면 첫 INN으로 규칙을 만들지 않고 사람에게 보낸다."""
    from checker.rowdiff import diff_rows

    old, new = edition("2023-08"), edition("2024-12")
    diff = diff_rows(old.rows, new.rows)
    limits = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))

    def review(**kwargs):
        return compare(
            [outcome(sources, LIST_ID, new, diff), outcome(sources, LIMITS_ID, limits)],
            sources,
            load_rules(policies, **kwargs),
            "2026-12-08T00:00:00Z",
        )

    unknown = {
        row["name"]
        for item in review().needs_review
        if item["reason"] == "NOTATION_NOT_IN_TABLE"
        for row in item["source_rows"]
    }
    rows = [r for r in diff["added"] if r["name"] in unknown and len(r["aliases"]) >= 2]
    assert rows, "표기가 둘 이상인 새 행이 보관본에 있어야 이 시험이 의미가 있다"
    row = rows[0]

    # 이미 규칙이 있는 INN이면 그 행은 "규칙이 있는 성분"으로 먼저 건너뛰어지므로, 규칙이 없는
    # INN 둘을 표에 더해 거기에 이 행의 표기를 하나씩 잇는다
    table = copy.deepcopy(raw)
    template = copy.deepcopy(table["ingredients"][0]["names"][0])
    for inn, alias in zip(("test-inn-alpha", "test-inn-beta"), row["aliases"][:2], strict=True):
        names_of = []
        for text in (inn, alias):
            entry = copy.deepcopy(template)
            entry["text"], entry["language"] = text, "en"
            names_of.append(entry)
        table["ingredients"].append({"inn": inn, "names": names_of})

    result = review(names=load_ingredient_names(write(tmp_path, table)))
    ambiguous = [r for r in result.needs_review if r["reason"] == "NOTATION_AMBIGUOUS"]
    assert any(row["name"] == r["source_rows"][0]["name"] for r in ambiguous)
    assert "test-inn-alpha" in ambiguous[0]["note"] and "test-inn-beta" in ambiguous[0]["note"]
    assert not [
        c for c in result.changes if row["name"] in str(c)
    ]  # 첫 INN으로 규칙을 만들지 않는다
