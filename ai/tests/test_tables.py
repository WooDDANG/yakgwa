"""표 파서: 마약단속부 통제물질 목록과 향정신약 수량 표.

2024-12-12판은 실제 PDF를, 이전 판(2021-02, 2021-10, 2023-08 보관본)은 그 PDF에서
pdfplumber가 읽은 표 칸(tests/fixtures/tables)을 쓴다.
"""

import pytest

from checker.tables import (
    edition_date,
    parse_psychotropic_limits,
    split_name_cell,
    split_names,
    substance_rows,
    term_key,
)


def by_alias(rows, alias):
    found = [row for row in rows if term_key(alias) in row["aliases"]]
    assert len(found) == 1, (alias, [row["name"] for row in found])
    return found[0]


def test_live_edition_pdf_reads_every_row(edition):
    parsed = edition("2024-12")
    assert len(parsed.rows) == 356
    assert parsed.problems == []  # 모든 칸의 글이 PDF 본문에도 있다(교차 확인)
    assert parsed.edition == "2024-12-12"
    assert {c for row in parsed.rows for c in row["categories"]} == {"N", "P", "SRM", "S", "C", "O"}
    prohibited = sorted(row["key"] for row in parsed.rows if row["prohibited"])
    assert prohibited == [
        "amphetamine",
        "cannabis(hastheshapeofacannabisplant)",
        "heroin",
        "methamphetamine",
        "methaqualone",
        "opium",
    ]


def test_concentration_exclusions_are_read(edition):
    rows = edition("2024-12").rows
    expected = {"ephedrine": 10, "pseudoephedrine": 10, "codeine": 1, "dihydrocodeine": 1}
    expected |= {"methylephedrine": 10, "norephedrine": 50, "phenylacetic acid": 10}
    for alias, percent in expected.items():
        assert by_alias(rows, alias)["exclusion_max_percent"] == percent, alias


def test_names_from_notes_become_aliases(edition):
    rows = edition("2024-12").rows
    assert by_alias(rows, "dexamphetamine")["key"] == "amphetamine"  # (INN:Dexamphetamine, ...)
    assert by_alias(rows, "pethidine")["name"].startswith(
        "1-methyl-4-phenylpiperidine"
    )  # (Ex. ...)
    assert by_alias(rows, "opium powder")["key"] == "opium"  # 이름 칸 안의 (INN:...)


@pytest.mark.parametrize(
    ("label", "rows", "prohibited", "marks"),
    [
        ("2021-02", 305, 5, {"-", "✓"}),
        ("2021-10", 317, 5, {"-", "✓"}),
        ("2023-08", 328, 4, {"ー", "✔"}),
    ],
)
def test_older_editions_use_other_marks(edition, label, rows, prohibited, marks):
    parsed = edition(label)
    assert len(parsed.rows) == rows
    assert parsed.problems == []
    assert sum(row["prohibited"] for row in parsed.rows) == prohibited
    assert {row["text"].rsplit(" | ", 1)[1] for row in parsed.rows} == marks


def test_salts_exception_mark_changed_between_editions(edition):
    # 2021년 판은 "*2", 2024년 판은 "**"로 '염은 규제 대상 아님'을 표시한다.
    for label in ("2021-02", "2024-12"):
        row = by_alias(edition(label).rows, "morphine-n-oxydo")
        assert row["salts_controlled"] is False
        assert not row["name"].endswith("*2") and not row["name"].endswith("**")


def test_unknown_values_are_kept_and_reported():
    rows, problems = substance_rows(
        [[1, "Newdrug", "X", "?"], [1, "Substance", "Category", "Mark"]]
    )
    assert len(rows) == 1  # 머리글은 건너뛰고, 모르는 값이 있는 행도 버리지 않는다
    assert rows[0]["prohibited"] is None and rows[0]["categories"] == ["X"]
    assert len(problems) == 2


def test_name_cell_lines_are_joined():
    assert split_name_cell("[(3-methyl-4-morpholino-2,2-\ndiphenyl)putyryl]piroridine") == (
        "[(3-methyl-4-morpholino-2,2-diphenyl)putyryl]piroridine",
        "",
    )
    assert split_name_cell(
        "Ephedrine, Pseudoephedrine\n(*Any substances containing 10% or\nless)"
    ) == (
        "Ephedrine, Pseudoephedrine",
        "*Any substances containing 10% or less",
    )
    assert split_name_cell("3-hydroxymorphinan (other than\ndextrorotatory one)")[0] == (
        "3-hydroxymorphinan (other than dextrorotatory one)"
    )


def test_names_split_on_commas_but_not_inside_chemical_names():
    assert split_names("4-FA,4FMP,4-Fluoroamphetamine") == ["4-FA", "4FMP", "4-Fluoroamphetamine"]
    assert split_names("1,1-Dimethyl 2-methyl-3-phenyloxirane") == [
        "1,1-Dimethyl 2-methyl-3-phenyloxirane"
    ]
    assert split_names("4,4'-DMAR") == ["4,4'-DMAR"]


def test_term_key_matches_spellings_across_editions():
    assert term_key("Alphameprodine") == term_key("α-meprodine")
    assert term_key("5-Meo-DIPT") == term_key("5-MeO-DIPT")
    assert term_key("Cannabis (Has the shape of a cannabis plant)") == "cannabis"
    assert term_key("Morphine-N-oxydo **") == "morphinenoxydo"


def test_edition_dates_in_three_styles():
    assert edition_date(["12 December. 2024"]) == "2024-12-12"
    assert edition_date(["31 May, 2023"]) == "2023-05-31"
    assert edition_date(["Controlled Substances List 7. Aug. 2020"]) == "2020-08-07"
    assert edition_date(["Controlled Substances List"]) is None


def test_psychotropic_limits_table(pdf):
    parsed = parse_psychotropic_limits(pdf("ncd_psychotropic_limits"))
    assert len(parsed.rows) == 81
    assert parsed.problems == []
    amounts = {row["key"]: (row["amount"], row["unit"], row["amount_mg"]) for row in parsed.rows}
    assert amounts["zolpidem"] == (300, "mg", 300)
    assert amounts["diazepam"] == (1.2, "g", 1200)
    assert amounts["ethylloflazepate"] == (60, "mg", 60)
    assert "Table (List of Psychotropics)" in parsed.frame
