"""Normalize the MFDS drug permit API pages (raw/mfds-*) into normalized/mfds_*.csv.

Outputs
  mfds_products.csv             one row per ITEM_SEQ (permit detail), with unit total and a derived dosage-form class
  mfds_ingredients.csv          one row per MFDS ingredient code (M-code): Korean name, English name, salt, base name
  mfds_product_ingredients.csv  product x ingredient x amount (deduplicated across package variants)
  mfds_dosage.csv               dosage text (UD) and the adult max daily dose when it parses unambiguously

Run: python -I data-pipeline/jp_rules/cli.py normalize-mfds
"""

from __future__ import annotations

import csv
import difflib
import glob
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from mfds_dosage import (
    CHILD,
    COUNT_UNITS,
    MASS_MG,
    NUM,
    RANGE,
    SOLID,
    UNIT_NORM,
    UNIT_RX,
    clean_ud,
    hi,
    max_daily,
    num,
    ud_text,
    unit,
)
from mfds_parsers import (
    CATIONS,
    FORM_RULES,
    KR_SALT,
    PREFIX_SALT,
    SALT_EN,
    UNIT_WORDS,
    base_name_en,
    dosage_form,
    kr_base,
    nfkc,
    num_or_none,
    parse_unit_total,
    romanize,
    sound,
)

__all__ = [
    "CATIONS",
    "CHILD",
    "COUNT_UNITS",
    "FORM_RULES",
    "KR_SALT",
    "MASS_MG",
    "NUM",
    "PREFIX_SALT",
    "RANGE",
    "SALT_EN",
    "SOLID",
    "UNIT_NORM",
    "UNIT_RX",
    "UNIT_WORDS",
    "base_name_en",
    "clean_ud",
    "dosage_form",
    "hi",
    "kr_base",
    "latest_date",
    "main",
    "max_daily",
    "nfkc",
    "num",
    "num_or_none",
    "pages",
    "parse_unit_total",
    "romanize",
    "sound",
    "ud_text",
    "unit",
]


def latest_date(root, source):
    """raw/<source>/ 아래 가장 최근 날짜 폴더 이름."""
    dates = sorted(p.name for p in (Path(root) / "raw" / source).iterdir() if p.is_dir())
    if not dates:
        raise FileNotFoundError(source)
    return dates[-1]


def pages(root, source, date=None):
    """식약처 API 쪽 파일을 이름 순서대로 읽어 (항목, 작업 폴더 기준 경로)를 낸다."""
    root = Path(root)
    date = date or latest_date(root, source)
    for f in sorted(glob.glob(str(root / "raw" / source / date / "page-*.json"))):
        with open(f, encoding="utf-8") as fh:
            items = json.load(fh)["body"]["items"]
        for it in items:
            yield it, str(Path(f).relative_to(root))


def _collect_products_and_dosage(root, date, listing):
    products, dosage, mat_rows = [], [], []
    main_codes = {}
    for it, path in pages(root, "mfds-permit-detail", date):
        seq = it["ITEM_SEQ"]
        totals = []
        mat_start = len(mat_rows)
        for grp in (it.get("MATERIAL_NAME") or "").split(";"):
            kv = dict(
                p.split(" : ", 1) if " : " in p else (p.strip(" :"), "") for p in grp.split("|")
            )
            if kv.get("성분명"):
                mat_rows.append(
                    (
                        seq,
                        nfkc(kv.get("총량")),
                        nfkc(kv["성분명"]),
                        nfkc(kv.get("분량")),
                        nfkc(kv.get("단위")),
                        nfkc(kv.get("규격")),
                    )
                )
                totals.append(nfkc(kv.get("총량")))
        total_text = (
            Counter(totals).most_common(1)[0][0] if totals else nfkc(it.get("TOTAL_CONTENT"))
        )
        unit_kind, tw, twu, tmethod = parse_unit_total(total_text)
        cls, ext, fmethod = dosage_form(it.get("ITEM_NAME"), it.get("CHART"))
        lst = listing.get(seq, {})
        products.append(
            {
                "item_seq": seq,
                "item_name": nfkc(it.get("ITEM_NAME")),
                "item_eng_name": nfkc(it.get("ITEM_ENG_NAME")),
                "entp_name": nfkc(it.get("ENTP_NAME")),
                "etc_otc": it.get("ETC_OTC_CODE"),
                "narcotic_kind_kr": it.get("NARCOTIC_KIND_CODE") or "",
                "status": it.get("CANCEL_NAME"),
                "cancel_date": it.get("CANCEL_DATE") or "",
                "permit_date": it.get("ITEM_PERMIT_DATE"),
                "induty_type": it.get("INDUTY_TYPE"),
                "product_type": nfkc(lst.get("PRDUCT_TYPE")),
                "atc_code": it.get("ATC_CODE") or "",
                "chart": nfkc(it.get("CHART")),
                "unit_total_text": total_text,
                "unit_kind": unit_kind or "",
                "unit_total_amount": tw if tw is not None else "",
                "unit_total_unit": twu or "",
                "unit_total_method": tmethod,
                "n_total_variants": len(set(totals)),
                "dosage_form_class": cls,
                "external_24_candidate": ext,
                "dosage_form_method": fmethod,
                "main_ingr_eng": nfkc(it.get("MAIN_INGR_ENG")),
                "source_path": path,
            }
        )
        main_codes[seq] = re.findall(r"\[(M\d+)\]([^|]+)", it.get("MAIN_ITEM_INGR") or "")
        ud = ud_text(it.get("UD_DOC_DATA"))
        n_ing = (
            len({r[2] for r in mat_rows[mat_start:]})
            or len(re.findall(r"\[M\d+\]", it.get("MAIN_ITEM_INGR") or ""))
            or 1
        )
        mine = mat_rows[mat_start:]
        strength = None
        if len({r[2] for r in mine}) == 1:
            q, uk = num_or_none(mine[0][3]), UNIT_WORDS.get(mine[0][4])
            if q and uk in ("mg", "g", "ug"):
                strength = q * {"mg": 1.0, "g": 1000.0, "ug": 0.001}[uk]
        amt, u, how, per_unit = (
            max_daily(ud, n_ing, it.get("ITEM_NAME") or "", cls, strength, unit_kind or "")
            if ud
            else (None, None, "no_text", None)
        )
        dosage.append(
            {
                "item_seq": seq,
                "ud_text": ud[:4000],
                "max_daily_amount": amt if amt is not None else "",
                "max_daily_unit": u or "",
                "max_daily_units": round(per_unit, 4) if per_unit is not None else "",
                "unit_strength_mg": strength if strength else "",
                "parse_method": how,
            }
        )
    return products, dosage, mat_rows, main_codes


def _collect_product_ingredients(root, date, mat_rows, main_codes):
    prod_ing = {}
    names_by_code = defaultdict(Counter)
    for it, path in pages(root, "mfds-main-ingredients", date):
        seq, code = it["ITEM_SEQ"], it.get("MTRAL_CODE")
        if not code:
            continue
        names_by_code[code][nfkc(it.get("MTRAL_NM"))] += 1
        key = (seq, code, it.get("TAMT_SEQ") or "1")
        prod_ing.setdefault(
            key,
            {
                "item_seq": seq,
                "m_code": code,
                "tamt_seq": it.get("TAMT_SEQ") or "1",
                "amount": nfkc(it.get("QNT")),
                "unit_kr": nfkc(it.get("INGD_UNIT_CD")),
                "ingredient_name_kr": nfkc(it.get("MTRAL_NM")),
                "source_path": path,
            },
        )
    have = {k[0] for k in prod_ing}
    fallback = 0
    for seq, _total, name, qty, unit_kr, _std in mat_rows:
        if seq in have:
            continue
        code = next(
            (c for c, n in main_codes.get(seq, []) if nfkc(n).lower() == name.lower()), None
        )
        if not code:
            continue
        key = (seq, code, "1")
        if key not in prod_ing:
            prod_ing[key] = {
                "item_seq": seq,
                "m_code": code,
                "tamt_seq": "1",
                "amount": qty,
                "unit_kr": unit_kr,
                "ingredient_name_kr": name,
                "source_path": "raw/mfds-permit-detail (MATERIAL_NAME)",
            }
            names_by_code[code][name] += 1
            fallback += 1
    return prod_ing, names_by_code, fallback


def _resolve_english_names(products, prod_ing, names_by_code):
    prod_codes = defaultdict(set)
    for (seq, code, _), _r in prod_ing.items():
        prod_codes[seq].add(code)
    eng_parts = {
        p["item_seq"]: [nfkc(x) for x in p["main_ingr_eng"].split("/") if nfkc(x)] for p in products
    }
    resolved, method = {}, {}
    changed, rnd = True, 0
    while changed and rnd < 6:
        changed, rnd = False, rnd + 1
        en_votes = defaultdict(Counter)
        for seq, codes in prod_codes.items():
            parts = eng_parts.get(seq) or []
            if len(set(parts)) != len(codes):
                continue
            unknown = [c for c in codes if c not in resolved]
            left = [p for p in parts if p not in {resolved[c] for c in codes if c in resolved}]
            if len(unknown) == 1 and len(left) == 1:
                en_votes[unknown[0]][left[0]] += 1
        for code, votes in en_votes.items():
            name, n = votes.most_common(1)[0]
            if n >= 1 and (len(votes) == 1 or n >= 2 * sum(votes.values()) / 3):
                resolved[code] = name
                method[code] = "single_ingredient" if rnd == 1 else f"elimination_round_{rnd}"
                changed = True

    rom_votes = defaultdict(Counter)
    for seq, codes in prod_codes.items():
        parts = eng_parts.get(seq) or []
        unknown = [c for c in codes if c not in resolved]
        left = [p for p in parts if p not in {resolved[c] for c in codes if c in resolved}]
        if not unknown or len(unknown) != len(left):
            continue
        for c in unknown:
            kr = sound(romanize(kr_base(names_by_code[c].most_common(1)[0][0])))
            scored = sorted(
                (
                    (difflib.SequenceMatcher(None, kr, sound(base_name_en(p)[0])).ratio(), p)
                    for p in left
                ),
                reverse=True,
            )
            if (
                scored
                and scored[0][0] >= 0.8
                and len(kr) >= 4
                and (len(scored) == 1 or scored[0][0] - scored[1][0] >= 0.2)
            ):
                rom_votes[c][scored[0][1]] += 1
    for c, v in rom_votes.items():
        resolved[c] = v.most_common(1)[0][0]
        method[c] = "romanization"

    ingredients = []
    for code, names in sorted(names_by_code.items()):
        en = resolved.get(code, "")
        base, salt = base_name_en(en) if en else ("", None)
        ingredients.append(
            {
                "m_code": code,
                "name_kr": names.most_common(1)[0][0],
                "name_en": en,
                "name_en_method": method.get(code, "unresolved"),
                "base_name_en": base,
                "salt_suffix_en": salt or "",
                "n_products": sum(1 for k in prod_ing if k[1] == code),
            }
        )
    return ingredients


def main(root, date=None):
    root = Path(root)
    out = root / "normalized"
    out.mkdir(parents=True, exist_ok=True)
    listing = {it["ITEM_SEQ"]: it for it, _ in pages(root, "mfds-permit-list", date)}
    products, dosage, mat_rows, main_codes = _collect_products_and_dosage(root, date, listing)
    prod_ing, names_by_code, fallback = _collect_product_ingredients(
        root, date, mat_rows, main_codes
    )
    ingredients = _resolve_english_names(products, prod_ing, names_by_code)

    def write(name, rows):
        with open(out / name, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)

    write("mfds_products.csv", products)
    write("mfds_product_ingredients.csv", list(prod_ing.values()))
    write("mfds_ingredients.csv", ingredients)
    write("mfds_dosage.csv", dosage)
    print(
        "products",
        len(products),
        "product_ingredients",
        len(prod_ing),
        "(detail fallback",
        fallback,
        ")",
        "ingredients",
        len(ingredients),
        "en resolved",
        sum(1 for i in ingredients if i["name_en"]),
    )
    print("unit_total_method", Counter(p["unit_total_method"] for p in products))
    print("dosage_form", Counter(p["dosage_form_class"] for p in products))
    print("max_daily", Counter(d["parse_method"] for d in dosage))
    return {
        "products": len(products),
        "product_ingredients": len(prod_ing),
        "ingredients": len(ingredients),
        "dosage": len(dosage),
    }
