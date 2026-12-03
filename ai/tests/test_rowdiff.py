"""판끼리 행 단위 비교: 실제 보관본 네 판(2021-02, 2021-10, 2023-08, 2024-12)."""

from checker.rowdiff import diff_rows, rows_fingerprint


def names(rows):
    return {row["name"] for row in rows}


def test_2021_new_substances_are_added(edition):
    diff = diff_rows(edition("2021-02").rows, edition("2021-10").rows)
    assert len(diff["added"]) == 12
    assert "Flualprazolam" in names(diff["added"])
    assert not (diff["removed"] or diff["updated"] or diff["split"] or diff["possible_renames"])


def test_2023_typo_fixes_are_renames_not_removals(edition):
    diff = diff_rows(edition("2021-10").rows, edition("2023-08").rows)
    assert len(diff["added"]) == 11
    assert diff["removed"] == []
    renames = {(p["old"]["name"], p["new"]["name"]) for p in diff["possible_renames"]}
    assert ("Oxyxmorphine", "Oxymorphone") in renames
    assert ("Propoxyphine", "Propoxyphene") in renames
    assert len(renames) == 5
    methaqualone = [u for u in diff["updated"] if u["new"]["name"] == "Methaqualone"]
    assert methaqualone[0]["fields"] == {"prohibited": {"old": True, "new": False}}


def test_2024_edition_changes(edition):
    diff = diff_rows(edition("2023-08").rows, edition("2024-12").rows)
    assert len(diff["added"]) == 27
    assert {"Bromazolam", "3-Methylmethcathinone,3-MMC"} <= names(diff["added"])
    assert diff["removed"] == []  # Alphameprodine → α-meprodine은 삭제가 아니라 이름 변경
    updated = {u["new"]["name"]: u["fields"] for u in diff["updated"]}
    assert updated["α-meprodine"] == {"name": {"old": "Alphameprodine", "new": "α-meprodine"}}
    assert updated["Methaqualone"] == {"prohibited": {"old": False, "new": True}}
    assert updated["Δ9 THC"]["note"]["new"] == ""  # '대마 유래 THC 제외' 주석 삭제
    # 사례 D: 대마가 '식물 형태'(금지)와 '식물 형태가 아닌 것'(마약)으로 나뉨
    (split,) = diff["split"]
    assert split["old"]["name"] == "Cannabis"
    assert sorted((row["categories"], row["prohibited"]) for row in split["new"]) == [
        (["C", "N"], True),
        (["N"], False),
    ]


def test_fingerprint_ignores_page_numbers_and_mark_glyphs(edition):
    rows = edition("2023-08").rows
    moved = [{**row, "page": row["page"] + 1, "text": row["text"] + " "} for row in rows]
    assert rows_fingerprint(rows) == rows_fingerprint(moved)
    assert rows_fingerprint(rows) != rows_fingerprint(rows[1:])
