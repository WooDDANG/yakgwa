"""일본 규칙 DB(sqlite)의 참조 데이터를 정책 원본 JSON(`data/policies/jp-reference/`)으로 내보낸다.

    python -I data-pipeline/jp_rules/cli.py export-reference --db <jp_rules.sqlite>

정책 JSON이 정본이고(ADR-0002/0006) BE 적재기가 MySQL에 동기화한다. 이 스크립트는 정본을 다시 만들 수
있게 저장소에 둔 것이며, DB는 읽기 전용으로만 연다. 테이블마다 파일 하나(`<테이블 이름>.json`)이고,
열 이름과 키(`substance_id`, `basis_id`, `list_id` 등)는 DB 그대로다. 행은 기본 키 순서라 같은 DB에서는
언제나 같은 바이트가 나온다. 식약처 `mfds_*`는 내보내지 않는다.

판정 설계·검수 기록(#460, ADR-0017)도 같은 방식으로 내보낸다: 표준 로직 유형·결과값·결정(D1~D29),
초안 규칙 71개와 근거, 확정 규칙에 흡수·삭제된 기록, 미결 질문, 데이터 요구사항, 테이블 출처, ChEMBL INN
후보(미검증). 엔진은 이 테이블을 읽지 않는다. 열 이름과 키는 DB 그대로이고, 추가한 열은 ChEMBL 후보의
`chembl_release`(CC BY-SA 3.0 표기용) 하나뿐이다.

내보내기 전에 외래 키 위반(`PRAGMA foreign_key_check`)이 있거나 기본 키가 겹치거나 인용 검증이 안 된
근거(`quote_verified`가 1이 아닌 행)가 있으면 실패한다. 초안 규칙이 확정 규칙·흡수·삭제 중 정확히 한 곳에
있지 않거나, ChEMBL 후보가 검증됨(`verified`가 1)으로 표시돼 있어도 실패한다.
"""

import json
import sqlite3
from pathlib import Path

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "data" / "policies" / "jp-reference"

# 테이블 이름 -> (기본 키 열). 외래 키 순서(부모 먼저)로 적었다.
TABLES: dict[str, tuple[str, ...]] = {
    "sources": ("source_id",),
    "source_files": ("path",),
    "legal_basis": ("basis_id",),
    "control_categories": ("category_code",),
    "psychotropic_schedules": ("schedule_code",),
    "designated_medical_use_codes": ("use_code",),
    "lists": ("list_id",),
    "substances": ("substance_id",),
    "substance_names": ("substance_id", "lang", "name_type"),
    "substance_categories": ("substance_id", "category_code"),
    "substance_medical_uses": ("substance_id", "use_code"),
    "list_clauses": ("clause_id",),
    "psychotropic_carry_limits_law": ("limit_id",),
    "psychotropic_carry_limits_ncd": ("limit_id",),
    "no_quantity_items": ("item_id",),
    # 판정 설계·검수 기록(#460). 부모 먼저.
    "evaluation_stages": ("stage",),
    "verdict_vocabulary": ("verdict",),
    "verdict_precedence": ("verdict",),
    "verdict_engine_mapping": ("verdict",),
    "canonical_logic_types": ("canonical_id",),
    "decisions": ("decision_id",),
    "draft_logic_types": ("logic_type_id",),
    "draft_logic_type_basis": ("logic_type_id", "basis_id"),
    "draft_logic_type_canonical_map": ("logic_type_id", "canonical_id"),
    "draft_rules": ("rule_id",),
    "draft_rule_basis": ("rule_id", "basis_id", "role"),
    "draft_rule_exceptions": ("rule_id", "seq"),
    "draft_decision_rules": ("decision_id", "rule_id"),
    "draft_rule_parameter_overrides": ("rule_id", "decision_id"),
    "curated_rules": ("rule_id",),
    "curated_rule_decisions": ("rule_id", "decision_id"),
    "curated_rule_merges": ("rule_id", "draft_rule_id"),
    "curated_dropped": ("draft_rule_id",),
    "curated_open_items": ("item_id",),
    "open_questions": ("id",),
    "data_requirements": ("requirement_id",),
    "table_provenance": ("table_name",),
    "substance_chembl_candidates": ("candidate_id",),
}

# DB에는 문자열로 들어 있지만 안에 든 것은 JSON인 열(조인 키가 아니라 문서다).
JSON_COLUMNS = {
    "lists": ("registry_spec_json",),
    "canonical_logic_types": ("inputs_json", "outcomes_json"),
    "decisions": ("question_ids_json", "canonical_ids_json", "parameters_json"),
    "draft_logic_types": (
        "inputs_json",
        "evaluation_steps_json",
        "possible_verdicts_json",
        "variants_json",
    ),
    "draft_rules": ("parameters_json", "documents_required_json"),
    "draft_rule_exceptions": ("basis_ids_json",),
    "draft_rule_parameter_overrides": ("parameters_json",),
    "curated_rules": ("parameters_json", "required_procedure_json"),
    "open_questions": ("related_rule_ids_json",),
    "data_requirements": ("logic_type_ids_json",),
}

# ChEMBL 후보는 CC BY-SA 3.0이라 ChEMBL ID와 함께 릴리스를 적는다(규칙 DB 문서 12절: ChEMBL 37).
CHEMBL_RELEASE = "ChEMBL 37"


def read_tables(db_path: Path) -> dict[str, list[dict]]:
    """DB(읽기 전용)에서 내보낼 테이블을 기본 키 순서로 읽는다."""
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        violations = con.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise ValueError(f"DB의 외래 키 위반 {len(violations)}건")
        out = {}
        for table, pk in TABLES.items():
            order = ", ".join(pk)
            rows = [dict(r) for r in con.execute(f"SELECT * FROM {table} ORDER BY {order}")]
            for column in JSON_COLUMNS.get(table, ()):
                for row in rows:
                    value = row.get(column)
                    if value is not None:
                        row[column] = json.loads(value)
            if table == "substance_chembl_candidates":
                for row in rows:
                    row["chembl_release"] = CHEMBL_RELEASE
            out[table] = rows
        return out
    finally:
        con.close()


def check_tables(tables: dict[str, list[dict]]) -> None:
    """기본 키 중복과 인용 검증 상태를 확인한다. 문제는 모아서 한 번에 알린다."""
    problems = []
    for table, pk in TABLES.items():
        keys = [tuple(r[c] for c in pk) for r in tables[table]]
        if len(set(keys)) != len(keys):
            problems.append(f"{table}: 기본 키 중복")
    problems += [
        f"legal_basis {r['basis_id']}: 인용 검증이 안 됨(quote_verified={r['quote_verified']})"
        for r in tables["legal_basis"]
        if r["quote_verified"] != 1
    ]
    problems += design_problems(tables)
    if problems:
        raise ValueError("\n".join(problems))


def design_problems(tables: dict[str, list[dict]]) -> list[str]:
    """초안 규칙이 확정 규칙·흡수·삭제 중 정확히 한 곳에 있는지, ChEMBL 후보가 미검증인지 본다."""
    problems = []
    places: dict[str, list[str]] = {r["rule_id"]: [] for r in tables["draft_rules"]}
    for r in tables["curated_rules"]:
        if r["rule_id"] in places:  # 확정 규칙 중 초안 출신(새 규칙은 초안에 없다)
            places[r["rule_id"]].append("확정 규칙")
    # 초안에 없는 ID를 가리키는 행은 외래 키 검사(foreign_key_check)가 잡는다
    for r in tables["curated_rule_merges"]:
        if r["draft_rule_id"] in places:
            places[r["draft_rule_id"]].append("흡수")
    for r in tables["curated_dropped"]:
        if r["draft_rule_id"] in places:
            places[r["draft_rule_id"]].append("삭제")
    for draft, where in sorted(places.items()):
        if len(where) != 1:
            problems.append(
                f"초안 규칙 {draft}: {where or '어디에도'} 없음 또는 여러 곳(정확히 한 곳이어야 함)"
            )
    problems += [
        f"substance_chembl_candidates {r['candidate_id']}: verified가 1인 후보는 아직 검증 절차가 없음"
        for r in tables["substance_chembl_candidates"]
        if r["verified"] != 0
    ]
    return problems


def render(rows: list[dict]) -> str:
    """행마다 한 줄인 JSON. 검토 diff가 행 단위로 작아진다."""
    lines = ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in rows)
    return '{\n "rows": [\n' + lines + "\n ]\n}\n"


def export(db_path: Path, out: Path = DEFAULT_OUT) -> dict[str, int]:
    """정책 JSON을 쓰고 테이블별 행 수를 돌려준다."""
    tables = read_tables(db_path)
    check_tables(tables)
    out.mkdir(parents=True, exist_ok=True)
    for table, rows in tables.items():
        (out / f"{table}.json").write_text(render(rows), encoding="utf-8")
    return {table: len(rows) for table, rows in tables.items()}


def check(db_path: Path, out: Path = DEFAULT_OUT) -> list[str]:
    """저장소의 정책 JSON이 DB에서 다시 내보낸 결과와 같은지 본다. 다른 파일 이름을 돌려준다."""
    tables = read_tables(db_path)
    check_tables(tables)
    stale = []
    for table, rows in tables.items():
        file = out / f"{table}.json"
        if not file.is_file() or file.read_text(encoding="utf-8") != render(rows):
            stale.append(file.name)
    return stale
