import sqlite3

import consistency_check

DDL = """
CREATE TABLE verdict_vocabulary(verdict TEXT);
CREATE TABLE draft_rules_canonical(rule_id TEXT, domain TEXT, canonical_id TEXT, verdict TEXT,
  verdict_otherwise TEXT, target_ref TEXT, target_note TEXT, parameters_json TEXT, notes_ko TEXT, confidence TEXT);
"""


def _db(rules):
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    con.executescript(DDL)
    con.executemany(
        "INSERT INTO verdict_vocabulary VALUES (?)",
        [("ALLOWED",), ("PROHIBITED",), ("REQUIRES_REVIEW",), ("_meta",)],
    )
    for r in rules:
        row = {
            "rule_id": "r",
            "domain": "d",
            "canonical_id": "X",
            "verdict": "ALLOWED",
            "verdict_otherwise": None,
            "target_ref": "",
            "target_note": "",
            "parameters_json": "",
            "notes_ko": "",
            "confidence": "high",
            **r,
        }
        con.execute(
            "INSERT INTO draft_rules_canonical VALUES (:rule_id,:domain,:canonical_id,:verdict,:verdict_otherwise,"
            ":target_ref,:target_note,:parameters_json,:notes_ko,:confidence)",
            row,
        )
    return con


def _checks(result):
    return {(f["rule_id"], f["check"]) for f in result["findings"]}


def test_어휘_밖_결과값을_찾는다():
    result = consistency_check.check(
        _db([{"rule_id": "a", "verdict": "MAYBE", "verdict_otherwise": "자유 서술"}])
    )

    assert _checks(result) == {
        ("a", "verdict_not_in_vocabulary"),
        ("a", "verdict_otherwise_free_text"),
    }


def test_낡은_참조와_결정과의_모순을_찾는다():
    rules = [
        {"rule_id": "s", "notes_ko": "jp_psychotropic_carry_limits.csv 참조"},
        {"rule_id": "p", "canonical_id": "V5_usage_period_cap", "notes_ko": "1개월분 이상이면"},
        {
            "rule_id": "c",
            "canonical_id": "V8_carrier_purpose_constraint",
            "verdict": "PROHIBITED",
            "notes_ko": "본인만",
        },
        {
            "rule_id": "ok",
            "canonical_id": "V8_carrier_purpose_constraint",
            "verdict": "PROHIBITED",
            "notes_ko": "타인 대리 금지",
        },
    ]

    result = consistency_check.check(_db(rules))

    assert _checks(result) == {
        ("s", "stale_reference"),
        ("p", "contradicts_decision"),
        ("c", "check_decision"),
    }


def test_보류와_낮은_확신은_미해결로_센다():
    result = consistency_check.check(
        _db([{"rule_id": "u", "verdict": "REQUIRES_REVIEW"}, {"rule_id": "l", "confidence": "low"}])
    )

    assert _checks(result) == {("u", "unresolved"), ("l", "unresolved")}


def test_같은_계열이_다른_결과값이면_충돌로_표시한다():
    rules = [
        {"rule_id": "x-other-2month", "verdict": "ALLOWED", "domain": "a"},
        {"rule_id": "y-other-2month", "verdict": "PROHIBITED", "domain": "b"},
    ]

    result = consistency_check.check(_db(rules))

    [o] = result["overlaps"]
    assert o["family"] == "2개월분(기타)" and o["verdict_conflict"] and o["domains"] == ["a", "b"]


def test_DB를_읽기_전용으로_연다(tmp_path):
    path = tmp_path / "r.sqlite"
    con = sqlite3.connect(path)
    con.executescript(DDL)
    con.commit()
    con.close()

    ro = consistency_check.open_readonly(path)

    try:
        ro.execute("CREATE TABLE z(a)")
        raise AssertionError("쓰기가 허용됨")
    except sqlite3.OperationalError:
        pass
    out = tmp_path / "out" / "c.json"
    assert consistency_check.run(path, out)["rules"] == 0 and out.exists()
