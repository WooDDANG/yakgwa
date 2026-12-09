"""규칙 DB → 정책 JSON(`data/policies/jp-reference/`) 내보내기(#458).

표본 DB로 내보내기 규칙을 보고, 저장소의 정책 JSON 자체가 PK·FK에 일관된지 DB 없이 확인한다.
원본 DB와 행 단위로 같은지는 YAKGWA_JP_DOCS_DIR가 있을 때만 비교한다.
"""

import json
import os
import sqlite3
from pathlib import Path

import export_reference
import pytest

POLICY_DIR = export_reference.DEFAULT_OUT
EXPECTED = {
    "sources": 82,
    "source_files": 128,
    "legal_basis": 332,
    "control_categories": 8,
    "psychotropic_schedules": 3,
    "designated_medical_use_codes": 12,
    "lists": 15,
    "substances": 1207,
    "substance_names": 2750,
    "substance_categories": 1208,
    "substance_medical_uses": 422,
    "list_clauses": 3,
    "psychotropic_carry_limits_law": 82,
    "psychotropic_carry_limits_ncd": 81,
    "no_quantity_items": 142,
    # 판정 설계·검수 기록(#460)
    "evaluation_stages": 3,
    "verdict_vocabulary": 7,
    "verdict_precedence": 6,
    "verdict_engine_mapping": 6,
    "canonical_logic_types": 14,
    "decisions": 29,
    "draft_logic_types": 30,
    "draft_logic_type_basis": 240,
    "draft_logic_type_canonical_map": 44,
    "draft_rules": 71,
    "draft_rule_basis": 429,
    "draft_rule_exceptions": 47,
    "draft_decision_rules": 64,
    "draft_rule_parameter_overrides": 64,
    "curated_rules": 38,
    "curated_rule_decisions": 76,
    "curated_rule_merges": 26,
    "curated_dropped": 9,
    "curated_open_items": 9,
    "open_questions": 38,
    "data_requirements": 42,
    "table_provenance": 55,
    "substance_chembl_candidates": 1794,
}
# 자식 (테이블, 열) -> 부모 (테이블, 열). 열이 null이면 검사하지 않는다.
FOREIGN_KEYS = [
    ("source_files", "source_id", "sources", "source_id"),
    ("legal_basis", "source_id", "sources", "source_id"),
    ("lists", "source_id", "sources", "source_id"),
    ("substances", "list_id", "lists", "list_id"),
    ("substances", "schedule_code", "psychotropic_schedules", "schedule_code"),
    ("substances", "source_id", "sources", "source_id"),
    ("substance_names", "substance_id", "substances", "substance_id"),
    ("substance_categories", "substance_id", "substances", "substance_id"),
    ("substance_categories", "category_code", "control_categories", "category_code"),
    ("substance_medical_uses", "substance_id", "substances", "substance_id"),
    ("substance_medical_uses", "use_code", "designated_medical_use_codes", "use_code"),
    ("list_clauses", "list_id", "lists", "list_id"),
    ("list_clauses", "source_id", "sources", "source_id"),
    ("psychotropic_carry_limits_law", "schedule_code", "psychotropic_schedules", "schedule_code"),
    ("psychotropic_carry_limits_law", "substance_id", "substances", "substance_id"),
    ("psychotropic_carry_limits_law", "source_id", "sources", "source_id"),
    ("psychotropic_carry_limits_law", "source_path", "source_files", "path"),
    ("psychotropic_carry_limits_ncd", "schedule_code", "psychotropic_schedules", "schedule_code"),
    ("psychotropic_carry_limits_ncd", "source_id", "sources", "source_id"),
    ("psychotropic_carry_limits_ncd", "source_path", "source_files", "path"),
    ("no_quantity_items", "list_id", "lists", "list_id"),
    ("no_quantity_items", "source_id", "sources", "source_id"),
    ("no_quantity_items", "source_path", "source_files", "path"),
    ("verdict_precedence", "verdict", "verdict_vocabulary", "verdict"),
    ("verdict_engine_mapping", "verdict", "verdict_vocabulary", "verdict"),
    ("canonical_logic_types", "stage", "evaluation_stages", "stage"),
    ("draft_logic_type_basis", "logic_type_id", "draft_logic_types", "logic_type_id"),
    ("draft_logic_type_basis", "basis_id", "legal_basis", "basis_id"),
    ("draft_logic_type_canonical_map", "logic_type_id", "draft_logic_types", "logic_type_id"),
    ("draft_logic_type_canonical_map", "canonical_id", "canonical_logic_types", "canonical_id"),
    ("draft_rules", "logic_type_id", "draft_logic_types", "logic_type_id"),
    ("draft_rule_basis", "rule_id", "draft_rules", "rule_id"),
    ("draft_rule_basis", "basis_id", "legal_basis", "basis_id"),
    ("draft_rule_exceptions", "rule_id", "draft_rules", "rule_id"),
    ("draft_decision_rules", "decision_id", "decisions", "decision_id"),
    ("draft_decision_rules", "rule_id", "draft_rules", "rule_id"),
    ("draft_rule_parameter_overrides", "rule_id", "draft_rules", "rule_id"),
    ("draft_rule_parameter_overrides", "decision_id", "decisions", "decision_id"),
    ("curated_rules", "canonical_id", "canonical_logic_types", "canonical_id"),
    ("curated_rules", "verdict", "verdict_vocabulary", "verdict"),
    ("curated_rules", "verdict_otherwise", "verdict_vocabulary", "verdict"),
    ("curated_rule_decisions", "rule_id", "curated_rules", "rule_id"),
    ("curated_rule_decisions", "decision_id", "decisions", "decision_id"),
    ("curated_rule_merges", "rule_id", "curated_rules", "rule_id"),
    ("curated_rule_merges", "draft_rule_id", "draft_rules", "rule_id"),
    ("curated_dropped", "draft_rule_id", "draft_rules", "rule_id"),
    ("curated_open_items", "rule_id", "curated_rules", "rule_id"),
    ("open_questions", "decision_id", "decisions", "decision_id"),
    ("substance_chembl_candidates", "substance_id", "substances", "substance_id"),
    ("substance_chembl_candidates", "ncd_limit_id", "psychotropic_carry_limits_ncd", "limit_id"),
]


def load(folder: Path) -> dict[str, list[dict]]:
    return {t: json.loads((folder / f"{t}.json").read_text("utf-8"))["rows"] for t in EXPECTED}


def small_db(path: Path, verified: int = 1) -> Path:
    con = sqlite3.connect(path)
    con.executescript(
        """
        PRAGMA foreign_keys=ON;
        CREATE TABLE sources(source_id TEXT PRIMARY KEY, publisher TEXT, lang TEXT, kind TEXT, url TEXT);
        CREATE TABLE source_files(path TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(source_id),
          sha256 TEXT, bytes INTEGER, fetched_at TEXT);
        CREATE TABLE legal_basis(basis_id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(source_id),
          quote TEXT NOT NULL, quote_verified INTEGER NOT NULL);
        CREATE TABLE lists(list_id TEXT PRIMARY KEY, registry_spec_json TEXT);
        """
        + "".join(
            f"CREATE TABLE {t}(k INTEGER PRIMARY KEY);"
            for t in export_reference.TABLES
            if t not in ("sources", "source_files", "legal_basis", "lists")
        )
    )
    con.execute("INSERT INTO sources VALUES('b','기관','ja','HTML','https://x')")
    con.execute("INSERT INTO sources VALUES('a','기관','ja','HTML','https://y')")
    con.execute("INSERT INTO legal_basis VALUES('x1','a','引用',?)", (verified,))
    con.execute("""INSERT INTO lists VALUES('l1', '{"file": "x"}')""")
    con.commit()
    con.close()
    return path


@pytest.fixture
def patched_tables(monkeypatch):
    """표본 DB에는 일부 열만 있어 기본 키를 단순하게 바꾼다."""
    pk = {t: ("k",) for t in export_reference.TABLES}
    pk.update(
        sources=("source_id",),
        source_files=("path",),
        legal_basis=("basis_id",),
        lists=("list_id",),
    )
    monkeypatch.setattr(export_reference, "TABLES", pk)
    return pk


def test_export_is_sorted_by_primary_key_and_parses_json_columns(tmp_path, patched_tables):
    counts = export_reference.export(small_db(tmp_path / "db.sqlite"), tmp_path / "out")
    assert counts["sources"] == 2 and counts["legal_basis"] == 1
    sources = json.loads((tmp_path / "out" / "sources.json").read_text("utf-8"))["rows"]
    assert [r["source_id"] for r in sources] == ["a", "b"]
    lists = json.loads((tmp_path / "out" / "lists.json").read_text("utf-8"))["rows"]
    assert lists[0]["registry_spec_json"] == {"file": "x"}


def test_export_is_reproducible_and_check_notices_drift(tmp_path, patched_tables):
    db = small_db(tmp_path / "db.sqlite")
    out = tmp_path / "out"
    export_reference.export(db, out)
    assert export_reference.check(db, out) == []
    (out / "sources.json").write_text('{"rows": []}\n', encoding="utf-8")
    assert export_reference.check(db, out) == ["sources.json"]


def test_export_refuses_unverified_citations(tmp_path, patched_tables):
    with pytest.raises(ValueError, match="x1: 인용 검증이 안 됨"):
        export_reference.export(small_db(tmp_path / "db.sqlite", verified=0), tmp_path / "out")


def test_committed_policy_json_has_the_documented_row_counts():
    assert {t: len(rows) for t, rows in load(POLICY_DIR).items()} == EXPECTED


def test_committed_policy_json_keeps_primary_and_foreign_keys_consistent():
    tables = load(POLICY_DIR)
    for table, pk in export_reference.TABLES.items():
        keys = [tuple(r[c] for c in pk) for r in tables[table]]
        assert len(keys) == len(set(keys)), table
    for child, column, parent, parent_column in FOREIGN_KEYS:
        parents = {r[parent_column] for r in tables[parent]}
        missing = {
            r[column] for r in tables[child] if r[column] is not None and r[column] not in parents
        }
        assert not missing, (child, column, sorted(map(str, missing))[:3])
    # 휴대 상한 82종은 모두 물질에 연결된다
    assert all(r["substance_id"] is not None for r in tables["psychotropic_carry_limits_law"])
    # 근거 332건은 모두 인용 검증을 통과했다
    assert all(r["quote_verified"] == 1 for r in tables["legal_basis"])


def test_every_draft_rule_is_in_exactly_one_place():
    """초안 71개는 확정 규칙 36·흡수 26·삭제 9 중 정확히 한 곳에 있다(DB 없이 정책 JSON만으로)."""
    tables = load(POLICY_DIR)
    assert export_reference.design_problems(tables) == []
    drafts = {r["rule_id"] for r in tables["draft_rules"]}
    curated = {r["rule_id"] for r in tables["curated_rules"]} & drafts
    merged = {r["draft_rule_id"] for r in tables["curated_rule_merges"]}
    dropped = {r["draft_rule_id"] for r in tables["curated_dropped"]}
    assert (len(curated), len(merged), len(dropped)) == (36, 26, 9)
    assert curated | merged | dropped == drafts
    assert not (curated & merged or curated & dropped or merged & dropped)


def test_design_problems_name_a_draft_that_is_missing_or_in_two_places():
    tables = {
        "draft_rules": [{"rule_id": "a"}, {"rule_id": "b"}, {"rule_id": "c"}],
        "curated_rules": [{"rule_id": "a"}],
        "curated_rule_merges": [{"rule_id": "a", "draft_rule_id": "b"}],
        "curated_dropped": [{"draft_rule_id": "a"}],
        "substance_chembl_candidates": [],
    }
    problems = export_reference.design_problems(tables)
    assert len(problems) == 2
    assert any("초안 규칙 a" in p for p in problems)  # 확정 규칙이자 삭제
    assert any("초안 규칙 c" in p and "어디에도" in p for p in problems)  # 어디에도 없음


def test_design_problems_leave_a_dangling_draft_id_to_the_foreign_key_check():
    tables = {
        "draft_rules": [{"rule_id": "a"}],
        "curated_rules": [{"rule_id": "a"}],
        "curated_rule_merges": [],
        "curated_dropped": [{"draft_rule_id": "typo"}],
        "substance_chembl_candidates": [],
    }
    assert export_reference.design_problems(tables) == []


def test_chembl_candidates_are_unverified_and_carry_the_release():
    rows = load(POLICY_DIR)["substance_chembl_candidates"]
    assert all(r["verified"] == 0 for r in rows)
    assert {r["chembl_release"] for r in rows} == {"ChEMBL 37"}
    assert all(r["chembl_id"].startswith("CHEMBL") for r in rows if r["chembl_id"])
    assert all((r["substance_id"] is None) != (r["ncd_limit_id"] is None) for r in rows)
    verified = [{"candidate_id": 1, "verified": 1}]
    problems = export_reference.design_problems(
        {
            "draft_rules": [],
            "curated_rules": [],
            "curated_rule_merges": [],
            "curated_dropped": [],
            "substance_chembl_candidates": verified,
        }
    )
    assert problems and "verified" in problems[0]


def test_committed_policy_json_matches_the_pipeline_citation_list():
    """파이프라인의 인용 목록(legal_basis.json)과 같은 근거·인용문이다."""
    pipeline = json.loads(
        (Path(export_reference.__file__).with_name("legal_basis.json")).read_text("utf-8")
    )
    policy = {r["basis_id"]: r for r in load(POLICY_DIR)["legal_basis"]}
    assert {b["basis_id"] for b in pipeline} == set(policy)
    for b in pipeline:
        row = policy[b["basis_id"]]
        assert (row["source_id"], row["file"], row["quote"]) == (
            b["source_id"],
            b["file"],
            b["quote"],
        )


def test_committed_policy_json_stays_small():
    assert sum(f.stat().st_size for f in POLICY_DIR.glob("*.json")) < 5_000_000


@pytest.mark.skipif(
    not os.environ.get("YAKGWA_JP_DOCS_DIR"), reason="YAKGWA_JP_DOCS_DIR가 없으면 건너뛴다"
)
def test_committed_policy_json_equals_the_source_database():
    db = Path(os.environ["YAKGWA_JP_DOCS_DIR"]) / "db" / "jp_rules.sqlite"
    assert export_reference.check(db, POLICY_DIR) == []
