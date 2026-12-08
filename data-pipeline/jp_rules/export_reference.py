"""일본 규칙 DB(sqlite)의 참조 데이터를 정책 원본 JSON(`data/policies/jp-reference/`)으로 내보낸다.

    python -I data-pipeline/jp_rules/cli.py export-reference --db <jp_rules.sqlite>

정책 JSON이 정본이고(ADR-0002/0006) BE 적재기가 MySQL에 동기화한다. 이 스크립트는 정본을 다시 만들 수
있게 저장소에 둔 것이며, DB는 읽기 전용으로만 연다. 테이블마다 파일 하나(`<테이블 이름>.json`)이고,
열 이름과 키(`substance_id`, `basis_id`, `list_id` 등)는 DB 그대로다. 행은 기본 키 순서라 같은 DB에서는
언제나 같은 바이트가 나온다. 식약처 `mfds_*`와 ChEMBL 후보, 판정 규칙·설계 기록(#460)은 내보내지 않는다.

내보내기 전에 외래 키 위반(`PRAGMA foreign_key_check`)이 있거나 기본 키가 겹치거나 인용 검증이 안 된
근거(`quote_verified`가 1이 아닌 행)가 있으면 실패한다.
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
}

# DB에는 문자열로 들어 있지만 안에 든 것은 JSON인 열(조인 키가 아니라 문서다).
JSON_COLUMNS = {"lists": ("registry_spec_json",)}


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
                    value = row[column]
                    row[column] = json.loads(value) if value is not None else None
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
    if problems:
        raise ValueError("\n".join(problems))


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
