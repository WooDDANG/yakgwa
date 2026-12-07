"""규칙 데이터와 표의 대조.

examples/rules-jp-sample.json은 2023-08 보관본(2023-05-31판) 기준의 예시 규칙 19개다.
"""

import copy

import pytest

from checker.compare import compare
from checker.pipeline import Outcome
from checker.rowdiff import diff_rows
from checker.rules import RuleSet, load_rules, validate_rule
from checker.tables import parse_psychotropic_limits

LIST_ID = "ncd-controlled-substances-list"
LIMITS_ID = "ncd-psychotropic-limits"


@pytest.fixture(scope="module")
def limits(pdf):
    return parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))


def outcome(sources, source_id, parsed, diff=None, problems=()):
    return Outcome(
        source_id,
        sources[source_id].url,
        "changed" if diff else "unchanged",
        lines=parsed.frame,
        rows=parsed.rows,
        row_changes=diff,
        edition=parsed.edition,
        table_problems=list(problems),
    )


def run_compare(sources, rules, old, new, limits):
    diff = diff_rows(old.rows, new.rows) if old is not new else None
    outcomes = [outcome(sources, LIST_ID, new, diff), outcome(sources, LIMITS_ID, limits)]
    return compare(outcomes, sources, rules, "2026-12-02T00:00:00Z")


def with_rule(rules: RuleSet, rule_id: str, **changes) -> RuleSet:
    edited = copy.deepcopy(rules)
    (rule,) = [r for r in edited.rules if r["rule_id"] == rule_id]
    rule.update(changes)
    return edited


def reasons(result):
    return sorted(item["reason"] for item in result.needs_review)


def test_sample_rules_are_valid_and_match_their_edition(sources, sample_rules, edition, limits):
    assert len(sample_rules.rules) == 19
    assert all(validate_rule(rule) == [] for rule in sample_rules.rules)
    f4 = edition("2023-08")
    result = run_compare(sources, sample_rules, f4, f4, limits)
    assert result.changes == [] and result.needs_review == []


def test_2024_edition_against_2023_rules(sources, sample_rules, edition, limits):
    result = run_compare(sources, sample_rules, edition("2023-08"), edition("2024-12"), limits)
    adds = [c for c in result.changes if c["op"] == "ADD"]
    assert len(result.changes) == len(adds) == 26  # 새 N·SRM 25개는 허가, 아편(O ✔)은 금지
    opium = [c["rule"] for c in adds if c["rule"]["ingredient_inn"] == "opium"]
    assert opium[0]["condition_type"] == "prohibited"
    assert opium[0]["verdict_if_triggered"] == "PROHIBITED"
    assert all(c["checks"] == {"table_read_cleanly": True} for c in adds)
    assert adds[0]["source_edition"] == "2024-12-12"
    # 대마 규칙은 두 행(식물 형태 금지 / 그 밖의 대마는 마약)에 해당해 사람이 나눈다.
    # 새 향정신약(Bromazolam)은 수량 표에 없어 조건을 정할 수 없다.
    assert reasons(result) == ["MULTIPLE_ROWS", "NEW_ROW_UNMAPPED"]
    cannabis = result.needs_review[0]
    assert cannabis["rule_id"] == "JP-IMPORT-cannabis-prohibited"
    assert len(cannabis["source_rows"]) == 2


def test_2023_edition_notes_need_review(sources, sample_rules, edition, limits):
    result = run_compare(sources, sample_rules, edition("2021-10"), edition("2023-08"), limits)
    notes = {r["rule_id"]: r for r in result.needs_review if r["reason"] == "NOTE_CHANGED"}
    # 메타돈: '약물 의존 치료용이면 반입 금지' 주석이 새로 생김(목적에 따른 조건)
    assert notes["JP-IMPORT-methadone-permit"]["new_note"].startswith("It is prohibited")
    # INN 이름만 더해진 암페타민 주석은 검토하지 않는다.
    assert "JP-IMPORT-amfetamine-prohibited" not in notes
    assert len(notes) == 5


def test_changed_values_become_updates(sources, sample_rules, edition, limits):
    rules = with_rule(sample_rules, "JP-IMPORT-pseudoephedrine-conc", value=5)
    rules = with_rule(rules, "JP-IMPORT-zolpidem-amount", value=0.3, unit="g")  # 300 mg와 같다
    rules = with_rule(rules, "JP-IMPORT-diazepam-amount", value=2000, unit="mg")
    rules = with_rule(
        rules,
        "JP-IMPORT-amfetamine-prohibited",
        condition_type="approval_required",
        verdict_if_triggered="APPROVAL_REQUIRED",
    )
    f4 = edition("2023-08")
    result = run_compare(sources, rules, f4, f4, limits)
    updates = {(c["rule_id"], c["field"]): c for c in result.changes}
    assert set(updates) == {
        ("JP-IMPORT-pseudoephedrine-conc", "value"),
        ("JP-IMPORT-diazepam-amount", "value"),
        ("JP-IMPORT-diazepam-amount", "unit"),
        ("JP-IMPORT-amfetamine-prohibited", "condition_type"),
        ("JP-IMPORT-amfetamine-prohibited", "verdict_if_triggered"),
    }
    pse = updates[("JP-IMPORT-pseudoephedrine-conc", "value")]
    assert (pse["old"], pse["new"], pse["effect"]) == (5, 10, "looser")
    assert pse["checks"] == {"table_read_cleanly": True, "number_in_quote": True}
    diazepam = updates[("JP-IMPORT-diazepam-amount", "value")]
    # 2000 mg → 1.2 g: 단위를 맞춰 비교하면 엄격해진다.
    assert (diazepam["new"], diazepam["effect"], diazepam["source_quote"]) == (
        1.2,
        "stricter",
        "Diazepam 1.2 g",
    )
    assert updates[("JP-IMPORT-diazepam-amount", "unit")]["new"] == "g"
    verdict = updates[("JP-IMPORT-amfetamine-prohibited", "verdict_if_triggered")]
    assert (verdict["new"], verdict["effect"]) == ("PROHIBITED", "stricter")


def test_removed_row_becomes_remove_and_rename_needs_review(sources, sample_rules, edition, limits):
    f4 = edition("2023-08")
    without_morphine = copy.copy(f4)
    without_morphine.rows = [row for row in f4.rows if row["key"] != "morphine"]
    result = run_compare(sources, sample_rules, f4, without_morphine, limits)
    assert [(c["op"], c["rule_id"]) for c in result.changes] == [
        ("REMOVE", "JP-IMPORT-morphine-permit")
    ]

    old_name = load_rules_with(sample_rules, "oxyxmorphine")  # 2021년 판의 오타 그대로 쓴 규칙
    result = run_compare(sources, old_name, edition("2021-10"), f4, limits)
    renamed = [r for r in result.needs_review if r["reason"] == "POSSIBLE_RENAME"]
    assert renamed[0]["rule_id"] == "JP-IMPORT-oxyxmorphine-permit"
    assert all(c.get("rule_id") != "JP-IMPORT-oxyxmorphine-permit" for c in result.changes)


def load_rules_with(rules: RuleSet, inn: str) -> RuleSet:
    edited = copy.deepcopy(rules)
    edited.rules.append(
        {
            **next(r for r in rules.rules if r["rule_id"] == "JP-IMPORT-morphine-permit"),
            "rule_id": f"JP-IMPORT-{inn}-permit",
            "ingredient_inn": inn,
        }
    )
    return edited


def test_ingredient_missing_from_table_needs_review(sources, sample_rules, edition, limits):
    rules = load_rules_with(sample_rules, "tramadol")  # 일본 통제물질 목록에 없다
    f4 = edition("2023-08")
    result = run_compare(sources, rules, f4, f4, limits)
    assert result.changes == []
    assert [(r["reason"], r["rule_id"]) for r in result.needs_review] == [
        ("NOT_IN_SOURCE", "JP-IMPORT-tramadol-permit")
    ]


def test_changes_from_a_badly_read_table_go_to_review(sources, sample_rules, edition, limits):
    rules = with_rule(sample_rules, "JP-IMPORT-codeine-conc", value=2)
    f4 = edition("2023-08")
    outcomes = [outcome(sources, LIST_ID, f4, problems=["3쪽: 알 수 없는 금지 표시 '?'"])]
    result = compare(outcomes, sources, rules, "2026-12-02T00:00:00Z")
    assert result.changes == []
    (review,) = result.needs_review
    assert review["reason"] == "CHECK_FAILED"
    assert review["change"]["checks"]["table_read_cleanly"] is False


def test_invalid_rule_file_is_rejected(tmp_path):
    path = tmp_path / "rules.json"
    path.write_text(
        '{"rules": [{"rule_id": "x", "country": "JP", "direction": "IMPORT",'
        ' "ingredient_inn": "a", "condition_type": "TOTAL_AMOUNT_MAX",'
        ' "verdict_if_triggered": "MAYBE", "source_id": "s"}]}',
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="verdict_if_triggered") as error:
        load_rules(path)
    assert "value와 unit" in str(error.value)
