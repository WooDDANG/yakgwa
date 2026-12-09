"""실제 정책 원본(data/policies/) 읽기와 대조(#267).

저장소의 정책 원본을 임시 폴더에 복사해 읽고, 고친 사본으로 실패 경우를 본다.
"""

import json
import shutil
from pathlib import Path

import pytest
from test_compare import LIMITS_ID, LIST_ID, outcome
from test_contracts import errors

import checker.__main__ as cli
from checker.compare import cites, compare
from checker.config import Source
from checker.policy_source import load_policy_source
from checker.rules import load_rules
from checker.tables import parse_psychotropic_limits

POLICIES = Path(__file__).parents[2] / "data" / "policies"
PAGES = Path(__file__).parent / "fixtures" / "pages"


@pytest.fixture
def policies(tmp_path) -> Path:
    root = tmp_path / "policies"
    shutil.copytree(POLICIES, root)
    return root


def write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def rules_of(ruleset, regulation_id: str) -> list[dict]:
    return [rule for rule in ruleset.rules if rule["regulation_id"] == regulation_id]


def test_reads_the_japanese_regulations(policies):
    ruleset = load_rules(policies)
    loaded = ruleset.loaded()
    assert loaded["format"] == "policy-source"
    files = {file.stem for file in (policies / "regulations" / "JP").glob("*.json")}
    assert loaded["regulations"] == len(files)
    assert {rule["regulation_id"] for rule in ruleset.rules} == files
    (zolpidem,) = rules_of(ruleset, "jp-psychotropic-zolpidem")
    assert zolpidem["rule_id"] == "jp-psychotropic-zolpidem:zolpidem"
    assert zolpidem["country"] == "JP"
    assert zolpidem["condition_type"] == "quantity_limit"
    assert (zolpidem["value"], zolpidem["unit"]) == (300, "mg")
    assert zolpidem["verdict_if_triggered"] == "APPROVAL_REQUIRED"
    review = rules_of(ruleset, "jp-cannabinoid-review")
    assert {(rule["condition_type"], rule["verdict_if_triggered"]) for rule in review} == {
        ("requires_review", "UNKNOWN")
    }


def test_ingredient_group_target_is_expanded_from_the_group_file(policies):
    ruleset = load_rules(policies)
    group = json.loads((policies / "ingredient-groups" / "jp-prohibited.json").read_text())
    prohibited = rules_of(ruleset, "jp-prohibited")
    assert [rule["ingredient_inn"] for rule in prohibited] == group["ingredients"]
    assert {rule["condition_type"] for rule in prohibited} == {"prohibited"}


def test_destination_class_target_applies_to_every_ingredient(policies):
    ruleset = load_rules(policies)
    (rule,) = rules_of(ruleset, "jp-days-supply-prescription")
    assert rule["ingredient_inn"] == "*"
    assert rule["applies_to"] == {
        "type": "DESTINATION_CLASS",
        "destinationClass": "PRESCRIPTION_CATEGORY",
    }
    assert (rule["condition_type"], rule["value"], rule["unit"]) == (
        "days_supply_limit",
        30,
        "days",
    )


def test_cites_follows_evidence_source_ids(policies):
    ruleset = load_rules(policies)
    (codeine, _) = rules_of(ruleset, "jp-codeine")
    sources = {
        path.stem: json.loads(path.read_text()) for path in (policies / "sources").glob("*.json")
    }

    def source(source_id: str, url: str) -> Source:
        return Source(id=source_id, country="JP", url=url, kind="html")

    # 같은 출처 ID
    narcotics_act = source("jp-narcotics-act", "https://example.invalid/other")
    assert cites(codeine, narcotics_act)
    # 점검 출처 ID가 달라도 evidence 출처 파일과 같은 문서(URL)면 가리킨다
    application = source("ncd-application", sources["ncd-application"]["url"])
    assert cites(rules_of(ruleset, "jp-narcotics")[0], application)
    # evidence에 없는 출처
    limits = source("ncd-psychotropics-list", sources["ncd-psychotropics-list"]["url"])
    assert not cites(codeine, limits)
    (zolpidem,) = rules_of(ruleset, "jp-psychotropic-zolpidem")
    assert cites(zolpidem, limits)


def test_real_rules_are_compared_with_the_controlled_substances_table(
    policies, sources, edition, pdf
):
    ruleset = load_rules(policies)
    limits = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))
    result = compare(
        [outcome(sources, LIST_ID, edition("2024-12")), outcome(sources, LIMITS_ID, limits)],
        sources,
        ruleset,
        "2026-12-02T00:00:00Z",
    )
    coverage = {item["source_id"]: item["rows_with_rules"] for item in result.coverage}
    assert coverage[LIST_ID] > 0 and coverage[LIMITS_ID] > 0
    # 지금 정책 원본은 2024-12판 표와 조건이 맞아 바꿀 값이 없다
    assert result.changes == []
    reviewed = {item["rule_id"] for item in result.needs_review}
    # 성분군에서 펼친 성분도 표의 행과 찾아 맞춘다(찾지 못하면 NOT_IN_SOURCE로 남는다)
    assert not [rule_id for rule_id in reviewed if rule_id.startswith("jp-narcotics:")]
    assert "jp-prohibited:methaqualone" not in reviewed


def test_value_change_in_the_table_is_proposed_for_the_real_rule(policies, sources, edition, pdf):
    path = policies / "regulations" / "JP" / "jp-psychotropic-zolpidem.json"
    data = json.loads(path.read_text())
    data["parameters"]["maximum"] = 999
    write(path, data)
    limits = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))
    result = compare(
        [outcome(sources, LIMITS_ID, limits)], sources, load_rules(policies), "2026-12-02T00:00:00Z"
    )
    (change,) = [c for c in result.changes if c["rule_id"] == "jp-psychotropic-zolpidem:zolpidem"]
    assert (change["field"], change["old"], change["new"]) == ("value", 999, 300)


def test_review_required_rule_is_not_rewritten_from_the_table(policies, sources, edition, pdf):
    result = compare(
        [outcome(sources, LIST_ID, edition("2024-12"))],
        sources,
        load_rules(policies),
        "2026-12-02T00:00:00Z",
    )
    assert not [c for c in result.changes if c.get("rule_id", "").startswith("jp-methadone")]


@pytest.mark.parametrize(
    ("edit", "reason"),
    [
        (lambda root: shutil.rmtree(root / "regulations" / "JP"), "규정 파일"),
        (lambda root: write(root / "stray.json", {"rules": []}), "알 수 없는 형식"),
        (lambda root: write(root / "regulations" / "JP" / "x" / "y.json", {}), "알 수 없는 형식"),
        (
            lambda root: write(
                root / "regulations" / "JP" / "jp-new.json",
                {
                    "direction": "IMPORT",
                    "target": {"type": "INGREDIENTS", "ingredients": ["a"]},
                    "ruleType": "banned_forever",
                    "parameters": {},
                    "evidence": [{"sourceId": "ncd-application", "locator": "-"}],
                },
            ),
            "알 수 없는 ruleType",
        ),
        (
            lambda root: write(
                root / "regulations" / "JP" / "jp-new.json",
                {
                    "direction": "IMPORT",
                    "target": {"type": "INGREDIENTS", "ingredientGroup": "no-such-group"},
                    "ruleType": "prohibited",
                    "parameters": {},
                    "evidence": [{"sourceId": "ncd-application", "locator": "-"}],
                },
            ),
            "성분군 'no-such-group'",
        ),
        (
            lambda root: write(
                root / "regulations" / "JP" / "jp-new.json",
                {
                    "direction": "IMPORT",
                    "target": {"type": "INGREDIENTS", "ingredients": ["a"]},
                    "ruleType": "prohibited",
                    "parameters": {},
                    "evidence": [{"sourceId": "no-such-source", "locator": "-"}],
                },
            ),
            "출처 'no-such-source'",
        ),
        (
            lambda root: write(root / "regulations" / "JP" / "jp-new.json", {"rules": []}),
            "알 수 없는 형식",
        ),
    ],
    ids=[
        "no-regulations",
        "stray-file",
        "nested-file",
        "unknown-rule-type",
        "missing-group",
        "missing-source",
        "demo-shape-in-regulations",
    ],
)
def test_broken_policy_source_fails_with_a_reason(policies, edit, reason):
    edit(policies)
    with pytest.raises(ValueError, match=reason):
        load_rules(policies)


def test_folder_without_known_format_fails_instead_of_reading_zero_rules(tmp_path):
    write(tmp_path / "medications" / "1.json", {"productName": "x"})
    with pytest.raises(ValueError, match="알 수 없는 형식"):
        load_rules(tmp_path)


def test_report_keeps_how_many_rules_were_read(policies, tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    monkeypatch.setattr(cli, "REPO_ROOT", tmp_path)  # .env가 없는 곳
    out = tmp_path / "report.json"
    code = cli.main(
        [
            "replay",
            "--source",
            "ncd-application",
            str(PAGES / "ncd_en_2025-03-13.html"),
            str(PAGES / "ncd_en_2025-05-11.html"),
            "--state-dir",
            str(tmp_path / "state"),
            "--rules",
            str(policies),
            "--out",
            str(out),
        ]
    )
    assert code == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["rules_loaded"]["format"] == "policy-source"
    count = len(list((policies / "regulations" / "JP").glob("*.json")))
    assert report["rules_loaded"]["regulations"] == count
    assert errors("check-result", report) == []
    assert f"규정 {count}개" in capsys.readouterr().err


def test_cli_fails_loudly_on_an_empty_policy_source(policies, tmp_path, monkeypatch, capsys):
    shutil.rmtree(policies / "regulations" / "JP")
    monkeypatch.setattr(cli, "REPO_ROOT", tmp_path)
    code = cli.main(
        [
            "replay",
            "--source",
            "ncd-application",
            str(PAGES / "ncd_en_2025-03-13.html"),
            str(PAGES / "ncd_en_2025-05-11.html"),
            "--rules",
            str(policies),
        ]
    )
    assert code == 2
    assert "규정 파일" in capsys.readouterr().err


def test_reads_the_japanese_reference_data_from_the_policy_json_alone(policies):
    """정책 원본 폴더만으로 일본 참조 데이터를 읽는다(#458, DB 없이)."""
    from checker.policy_source import read_jp_reference

    tables = read_jp_reference(policies)
    assert len(tables["substances"]) == 1207
    assert len(tables["substance_names"]) == 2750
    assert len(tables["legal_basis"]) == 332
    assert len(tables["psychotropic_carry_limits_law"]) == 82
    law = {limit["substance_id"] for limit in tables["psychotropic_carry_limits_law"]}
    assert law <= {s["substance_id"] for s in tables["substances"]}
    # 참조 데이터가 있어도 규정 읽기는 그대로다
    count = len(list((policies / "regulations" / "JP").glob("*.json")))
    assert load_policy_source(policies).regulation_count == count


def test_reference_data_with_an_unknown_shape_fails_with_a_reason(policies):
    from checker.policy_source import read_jp_reference

    write(policies / "jp-reference" / "lists.json", {"items": []})
    with pytest.raises(ValueError, match="rows 목록이 없다"):
        read_jp_reference(policies)


def test_folder_without_reference_data_reads_as_empty(tmp_path):
    from checker.policy_source import read_jp_reference

    assert read_jp_reference(tmp_path) == {}


def test_reads_the_design_records_from_the_policy_json_alone(policies):
    """판정 설계·검수 기록(#460)도 정책 원본만으로 읽는다."""
    from checker.policy_source import (
        draft_rule_places,
        read_jp_reference,
    )

    tables = read_jp_reference(policies)
    assert len(tables["canonical_logic_types"]) == 14
    assert {d["decision_id"] for d in tables["decisions"]} == {f"D{i}" for i in range(1, 30)}
    assert len(tables["draft_rules"]) == 71
    # 초안 71개는 확정 규칙 36·흡수 26·삭제 9로 각각 정확히 한 곳에 있다
    places = draft_rule_places(tables)
    assert all(len(where) == 1 for where in places.values())
    counts = {
        kind: sum(w == [kind] for w in places.values()) for kind in ("curated", "merged", "dropped")
    }
    assert counts == {"curated": 36, "merged": 26, "dropped": 9}
    # ChEMBL 후보는 모두 미검증이고 릴리스가 적혀 있다
    candidates = tables["substance_chembl_candidates"]
    assert candidates and all(c["verified"] == 0 and c["chembl_release"] for c in candidates)


def test_interpretation_bound_rules_for_the_human_confirmation_branch(policies):
    from checker.policy_source import interpretation_bound_rules, read_jp_reference

    tables = read_jp_reference(policies)
    bound = interpretation_bound_rules(tables)
    assert len(bound) == 20
    assert list(bound) == sorted(bound)
    assert bound["jp-narcotics_psychotropics-ergot-precursor-exemption"] == ["D1", "D2"]
    interpretation = {d["decision_id"] for d in tables["decisions"] if d["is_interpretation"] == 1}
    assert interpretation == {"D1", "D2", "D3", "D4", "D6", "D7", "D8", "D15"}
    assert all(set(ids) <= interpretation for ids in bound.values())


def test_interpretation_lookup_needs_the_design_tables(tmp_path):
    from checker.policy_source import interpretation_bound_rules

    with pytest.raises(ValueError, match="decisions.json"):
        interpretation_bound_rules({})


@pytest.mark.parametrize("data", [[], "rows", 42, None])
def test_non_object_reference_data_fails_with_a_reason(policies, data):
    from checker.policy_source import read_jp_reference

    write(policies / "jp-reference" / "lists.json", data)
    with pytest.raises(ValueError, match=r"lists\.json: .*객체가 아니다"):
        read_jp_reference(policies)
