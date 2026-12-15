"""Normalize Japanese controlled-substance lists from raw/ into normalized/jp_substances.csv
and normalized/jp_psychotropic_carry_limits.csv.

Run: python -I data-pipeline/jp_rules/cli.py normalize-jp-lists
Every row keeps source_id + source_path + source_row so it can be traced back to the raw file.
"""

from __future__ import annotations

import csv
import pathlib
from collections import Counter

from jp_lists_parsers import (
    FIELDS,
    NQ_FIELDS,
    clean,
    excel_date,
    latest,
    num,
    parse_designated_substances,
    parse_mhlw_simple_lists,
    parse_ncd_controlled_en,
    parse_no_quantity_lists,
    parse_psychotropic_carry_limits,
    parse_psychotropic_carry_limits_law,
    sheet_rows,
    table,
)

__all__ = [
    "FIELDS",
    "clean",
    "excel_date",
    "latest",
    "num",
    "run",
    "sheet_rows",
    "table",
]


def _write_csv(path, fieldnames, rows, *, restval=""):
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames, restval=restval)
        w.writeheader()
        w.writerows(rows)


def run(root):
    """원본(raw/)에서 normalized/jp_*.csv를 만든다. 행 수 요약을 돌려준다."""
    root = pathlib.Path(root)
    out = root / "normalized"
    rows = []

    def add(**kw):
        r = {k: "" for k in FIELDS}
        r.update({k: (v if isinstance(v, str) else str(v)) for k, v in kw.items()})
        rows.append(r)

    parse_mhlw_simple_lists(root, add)
    medical_use_legend = parse_designated_substances(root, add)
    parse_ncd_controlled_en(root, add)

    out.mkdir(parents=True, exist_ok=True)
    _write_csv(out / "jp_substances.csv", FIELDS, rows)
    _write_csv(
        out / "jp_designated_medical_use_legend.csv",
        ["code", "text", "source_row"],
        medical_use_legend,
    )

    limits = parse_psychotropic_carry_limits(root)
    _write_csv(out / "jp_psychotropic_carry_limits.csv", list(limits[0].keys()), limits)

    print(Counter(r["list_id"] for r in rows))
    print(
        "ncd categories",
        Counter(r["category"] for r in rows if r["list_id"] == "ncd_controlled_en"),
    )
    print("psychotropic limits", len(limits), Counter(l["schedule"] for l in limits))

    law_rows = parse_psychotropic_carry_limits_law(root)
    _write_csv(out / "jp_psychotropic_carry_limits_law.csv", list(law_rows[0].keys()), law_rows)
    print(
        "law psychotropic limits",
        len(law_rows),
        Counter(r["schedule"] for r in law_rows),
        "unparsed amounts",
        [r["amount_text"] for r in law_rows if r["amount"] is None],
    )

    nq, meta = parse_no_quantity_lists(root)
    _write_csv(out / "jp_no_quantity_lists.csv", NQ_FIELDS, nq)
    _write_csv(out / "jp_no_quantity_list_meta.csv", list(meta[0].keys()), meta)
    print(
        "no-quantity lists",
        Counter(r["list_id"] for r in nq),
        "parse notes",
        [r["number"] for r in nq if r.get("parse_note")],
    )
    return {
        "substances": len(rows),
        "limits_ncd": len(limits),
        "limits_law": len(law_rows),
        "no_quantity": len(nq),
    }
