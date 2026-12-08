"""Normalize Japanese controlled-substance lists from raw/ into normalized/jp_substances.csv
and normalized/jp_psychotropic_carry_limits.csv.

Run: python -I data-pipeline/jp_rules/cli.py normalize-jp-lists
Every row keeps source_id + source_path + source_row so it can be traced back to the raw file.
"""

import csv
import datetime
import glob
import pathlib
import re
import unicodedata
from collections import Counter

import openpyxl
import pdfplumber
import xlrd

FIELDS = [
    "list_id",
    "law_basis",
    "category",
    "schedule",
    "number",
    "name_ja",
    "alias_ja",
    "name_en",
    "alias_en",
    "prohibited",
    "medical_use_class",
    "designated_date",
    "note",
    "source_id",
    "source_path",
    "source_row",
]


def latest(root, source_id, pattern="*"):
    files = sorted(glob.glob(str(pathlib.Path(root) / "raw" / source_id / "*" / pattern)))
    if not files:
        raise FileNotFoundError(source_id)
    return pathlib.Path(files[-1])


def clean(v):
    if v is None:
        return ""
    s = unicodedata.normalize("NFKC", str(v)).replace("\n", " ").strip()
    s = re.sub(r"\s+", " ", s)
    return "" if s in ("-", "―", "None") else s


def excel_date(v):
    if v in (None, ""):
        return ""
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    s = clean(v)
    if re.fullmatch(r"\d+(\.0)?", s):
        return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(float(s)))).isoformat()
    return s


def num(v):
    s = clean(v)
    return str(int(float(s))) if re.fullmatch(r"\d+(\.0)?", s) else s


def sheet_rows(path):
    """Yield (sheet_name, row_index, values) for xls or xlsx."""
    if path.suffix == ".xls":
        wb = xlrd.open_workbook(str(path))
        for sh in wb.sheets():
            for i in range(sh.nrows):
                yield sh.name, i + 1, sh.row_values(i)
    else:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        for ws in wb.worksheets:
            for i, row in enumerate(ws.iter_rows(values_only=True)):
                yield ws.title, i + 1, list(row)


def table(path, header_first, sheet_filter=None):
    """Rows below the header row whose first non-empty cell equals header_first, as dicts by header."""
    headers = {}
    for sheet, i, vals in sheet_rows(path):
        if sheet_filter and not sheet_filter(sheet):
            continue
        cells = [clean(v) for v in vals]
        nonempty = [c for c in cells if c]
        if nonempty and nonempty[0] == header_first:
            headers[sheet] = cells
            continue
        if sheet in headers and any(cells):
            h = headers[sheet]
            yield sheet, i, {h[j]: vals[j] for j in range(min(len(h), len(vals))) if h[j]}


def run(root):
    """원본(raw/)에서 normalized/jp_*.csv를 만든다. 행 수 요약을 돌려준다."""
    root = pathlib.Path(root)
    out = root / "normalized"
    rows = []

    def add(**kw):
        r = {k: "" for k in FIELDS}
        r.update({k: (v if isinstance(v, str) else str(v)) for k, v in kw.items()})
        rows.append(r)

    def mhlw_simple(source_id, list_id, law_basis, category, name_col="物質名", alias_col=None):
        p = latest(root, source_id, "*.xls*")
        for sheet, i, d in table(p, "番号"):
            n = num(d.get("番号"))
            name = clean(d.get(name_col) or d.get("名称"))
            if not n or not name:
                continue
            alias = clean(
                d.get(alias_col) if alias_col else (d.get("別名・俗称") or d.get("別名・俗称等"))
            )
            clause = name.startswith(("前各号", "各号"))
            add(
                list_id=list_id,
                law_basis=law_basis,
                category="catch_all_clause" if clause else category,
                note=f"catch-all clause of the {category} list, not a single substance"
                if clause
                else "",
                schedule=clean(d.get("区分")),
                number=n,
                name_ja=name,
                alias_ja=alias,
                designated_date=excel_date(d.get("指定日")),
                source_id=source_id,
                source_path=str(p.relative_to(root)),
                source_row=f"{sheet}!{i}",
            )

    mhlw_simple(
        "mhlw-narcotics-list-act-art2",
        "narcotics_act_appendix1",
        "麻薬及び向精神薬取締法 別表第一",
        "narcotic",
    )
    mhlw_simple(
        "mhlw-narcotics-list-order-art1", "narcotics_order_art1", "麻薬等指定政令 第1条", "narcotic"
    )
    mhlw_simple(
        "mhlw-deemed-narcotics-list",
        "deemed_narcotics_order_art6",
        "麻薬等指定政令 第6条",
        "deemed_narcotic",
    )
    mhlw_simple(
        "mhlw-psychotropics-list-act-art2",
        "psychotropics_act_appendix3",
        "麻薬及び向精神薬取締法 別表第三",
        "psychotropic",
        name_col="名称",
    )
    mhlw_simple(
        "mhlw-psychotropics-list-order-art4",
        "psychotropics_order_art4",
        "麻薬等指定政令 第4条",
        "psychotropic",
        name_col="名称",
    )

    # Designated substances (指定薬物): JA individual + generic + "existing substances inside generic groups"; EN joined on number.
    ja = latest(root, "mhlw-designated-substances-ja", "*.xlsx")
    en = latest(root, "mhlw-designated-substances-en", "*.xlsx")
    en_by_no = {}
    for sheet, i, d in table(en, "No."):
        n = num(d.get("No."))
        if n and sheet.startswith("Current"):
            en_by_no[n] = (clean(d.get("Name")), clean(d.get("Other Name")), f"{sheet}!{i}")
    for sheet, i, d in table(ja, "省令番号", lambda s: "個別" in s):
        n = num(d.get("省令番号"))
        name = clean(d.get("指定薬物名称"))
        if not n or not name:
            continue
        e = en_by_no.get(n, ("", "", ""))
        add(
            list_id="designated_individual",
            law_basis="指定薬物省令 第1条 (個別指定)",
            category="designated_substance",
            number=n,
            name_ja=name,
            alias_ja=clean(d.get("通称等")),
            name_en=e[0],
            alias_en=e[1],
            medical_use_class=clean(d.get("医療等の用途区分")),
            designated_date=excel_date(d.get("指定年月日")),
            note="" if e[0] else "no EN row for this number",
            source_id="mhlw-designated-substances-ja",
            source_path=str(ja.relative_to(root)),
            source_row=f"{sheet}!{i}",
        )
    medical_use_legend = []
    for sheet, i, d in table(ja, "省令番号", lambda s: "包括" in s and "既存" not in s):
        n = num(d.get("省令番号"))
        name = clean(d.get("対象物質群の基本骨格"))
        if not n or not name:
            continue
        if not n.isdigit() or int(n) < 363:  # legend rows; parsed separately below
            continue
        if name.startswith(("前各号", "各号")):
            add(
                list_id="designated_generic_group",
                law_basis="指定薬物省令 第1条",
                category="catch_all_clause",
                number=n,
                name_ja=name,
                note="catch-all clause (products containing designated substances)",
                source_id="mhlw-designated-substances-ja",
                source_path=str(ja.relative_to(root)),
                source_row=f"{sheet}!{i}",
            )
            continue
        add(
            list_id="designated_generic_group",
            law_basis="指定薬物省令 第1条 (包括指定)",
            category="designated_substance",
            number=n,
            name_ja=name,
            medical_use_class=clean(d.get("医療等の\n用途区分") or d.get("医療等の 用途区分")),
            note="generic scheduling by core structure; excluded: "
            + clean(d.get("指定対象から除外される物質"))[:300],
            source_id="mhlw-designated-substances-ja",
            source_path=str(ja.relative_to(root)),
            source_row=f"{sheet}!{i}",
        )
    # Legend of 医療等の用途区分 (codes used in medical_use_class): ① = 1 (items 一~五), ② = 2a..2j, ※
    legend_code, in_legend = None, False
    for sheet, i, vals in sheet_rows(ja):
        if "包括" not in sheet or "既存" in sheet:
            continue
        cells = [clean(v) for v in vals if clean(v)]
        if not cells:
            continue
        if cells[0] == "医療等の用途":
            in_legend = True
            continue
        if not in_legend or cells[0].startswith("("):
            continue
        raw0 = next((str(v).strip() for v in vals if v not in (None, "") and str(v).strip()), "")
        if raw0 in ("①", "②"):  # NFKC turns circled digits into 1/2, so check the raw cell
            legend_code = "1" if raw0 == "①" else "2"
            cells = cells[1:]
        text = " ".join(cells)
        m = re.match(r"^([a-j])[.．]\s*(.*)$", text)
        if cells and cells[0] == "※":
            medical_use_legend.append(
                {
                    "code": "※",
                    "text": " ".join(cells[1:]).replace("12のほか", "①②のほか"),
                    "source_row": f"{sheet}!{i}",
                }
            )
        elif m:
            medical_use_legend.append(
                {"code": "2" + m.group(1), "text": m.group(2), "source_row": f"{sheet}!{i}"}
            )
        elif legend_code == "1" and not any(r["code"] == "1" for r in medical_use_legend):
            medical_use_legend.append({"code": "1", "text": text, "source_row": f"{sheet}!{i}"})
        elif (
            legend_code == "1"
        ):  # items 二~五 and the persons list under 一 belong to the same code ①
            medical_use_legend[-1]["text"] += " / " + text
            medical_use_legend[-1]["source_row"] = (
                medical_use_legend[-1]["source_row"].split("-")[0] + f"-{i}"
            )
    for sheet, i, d in table(ja, "名称", lambda s: "既存" in s):
        name = clean(d.get("名称"))
        if not name:
            continue
        add(
            list_id="designated_within_generic",
            law_basis="指定薬物省令 第1条 (包括指定に含まれる既存指定薬物)",
            category="designated_substance",
            name_ja=name,
            alias_ja=clean(d.get("通称等")),
            designated_date=excel_date(d.get("個別指定時の指定年月日")),
            note=sheet,
            source_id="mhlw-designated-substances-ja",
            source_path=str(ja.relative_to(root)),
            source_row=f"{sheet}!{i}",
        )
    for sheet, i, d in table(en, "No.", lambda s: s.startswith("Former")):
        name = clean(d.get("Name"))
        if not name:
            continue
        add(
            list_id="former_designated_now_narcotic",
            law_basis="(EN reference) Former DS, currently Narcotics",
            category="narcotic",
            number=num(d.get("No.")),
            name_en=name,
            alias_en=clean(d.get("Other Name")),
            source_id="mhlw-designated-substances-en",
            source_path=str(en.relative_to(root)),
            source_row=f"{sheet}!{i}",
        )

    # NCD English controlled-substances list (traveller-facing; categories N/P1-3/SRM/C/O etc.)
    ncd = latest(root, "ncd-controlled-list-en", "*.pdf")
    with pdfplumber.open(ncd) as pdf:
        for pi, page in enumerate(pdf.pages, 1):
            for t in page.extract_tables():
                for ri, r in enumerate(t):
                    if not r or not r[0] or clean(r[0]) == "Substance" or len(r) < 2:
                        continue
                    cat = clean(r[1])
                    if not cat or not re.fullmatch(r"[A-Za-z0-9 ,/()-]+", cat):
                        continue
                    name = clean(r[0])
                    m = re.search(r"[（(]\s*Ex\.(.*?)[)）]", name)
                    add(
                        list_id="ncd_controlled_en",
                        law_basis="NCD Controlled Substances List (2024-12-12)",
                        category=cat,
                        name_en=re.sub(r"[（(]\s*Ex\..*?[)）]", "", name).strip(),
                        alias_en=clean(m.group(1)) if m else "",
                        prohibited="yes"
                        if clean(r[2] if len(r) > 2 else "") not in ("", "―")
                        else "no",
                        note=clean(r[2]) if len(r) > 2 and clean(r[2]) not in ("", "―") else "",
                        source_id="ncd-controlled-list-en",
                        source_path=str(ncd.relative_to(root)),
                        source_row=f"p{pi}#{ri}",
                    )

    out.mkdir(parents=True, exist_ok=True)
    with open(out / "jp_substances.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, FIELDS)
        w.writeheader()
        w.writerows(rows)

    with open(out / "jp_designated_medical_use_legend.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, ["code", "text", "source_row"])
        w.writeheader()
        w.writerows(medical_use_legend)

    # Psychotropic carry-without-permit limits (NCD total.pdf): "<Name> <qty> <unit>" under Schedule headers.
    tot = latest(root, "ncd-psychotropics-total-en", "*.pdf")
    limits = []
    with pdfplumber.open(tot) as pdf:
        for t in pdf.pages[0].extract_tables():
            for row in t:
                for cell in row:
                    if not cell:
                        continue
                    sched = None
                    for line in cell.split("\n"):
                        line = clean(line)
                        m = re.fullmatch(r"Schedule (I{1,3})", line)
                        if m:
                            sched = m.group(1)
                            continue
                        m = re.fullmatch(r"(.+?) ([\d.]+) ?(mg|g)", line)
                        if m and sched:
                            limits.append(
                                {
                                    "schedule": sched,
                                    "name_en": m.group(1),
                                    "amount": m.group(2),
                                    "unit": m.group(3),
                                    "source_id": "ncd-psychotropics-total-en",
                                    "source_path": str(tot.relative_to(root)),
                                }
                            )
    with open(out / "jp_psychotropic_carry_limits.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, list(limits[0].keys()))
        w.writeheader()
        w.writerows(limits)

    print(Counter(r["list_id"] for r in rows))
    print(
        "ncd categories",
        Counter(r["category"] for r in rows if r["list_id"] == "ncd_controlled_en"),
    )
    print("psychotropic limits", len(limits), Counter(l["schedule"] for l in limits))

    # --- Authoritative psychotropic carry limits: 麻薬及び向精神薬取締法施行規則 別表第一 (第27条) ---
    KANJI = {
        "〇": "0",
        "一": "1",
        "二": "2",
        "三": "3",
        "四": "4",
        "五": "5",
        "六": "6",
        "七": "7",
        "八": "8",
        "九": "9",
        "・": ".",
    }

    def kanji_amount(s):
        s = unicodedata.normalize("NFKC", s).strip()
        m = re.fullmatch(r"([〇一二三四五六七八九・]+)\s*(mg|g)", s)
        if not m:
            return None, None
        return float("".join(KANJI[c] for c in m.group(1))), m.group(2)

    law_md = root / "normalized" / "laws" / "egov-narcotics-act-rules.md"
    law_rows, sched, inside = [], "", False
    for ln_no, ln in enumerate(law_md.read_text(encoding="utf-8").splitlines(), 1):
        if ln.startswith("## 別表第一"):
            inside = True
            continue
        if inside and ln.startswith("## "):
            break
        if not (inside and ln.startswith("|")):
            continue
        cells = [c.strip() for c in ln.strip().strip("|").split("|")]
        if len(cells) == 3:
            sched = cells[0] or sched
            name, amt = cells[1], cells[2]
        elif len(cells) == 2:
            name, amt = cells
        else:
            continue
        value, unit = kanji_amount(amt)
        alias = re.search(r"（別名([^）]+)）", name)
        law_rows.append(
            {
                "schedule": sched,
                "name_ja": name,
                "alias_ja": alias.group(1) if alias else "",
                "amount": value,
                "unit": unit,
                "amount_text": amt,
                "source_id": "egov-narcotics-act-rules",
                "source_path": str(latest(root, "egov-narcotics-act-rules").relative_to(root)),
                "normalized_file": str(law_md.relative_to(root)),
                "normalized_line": ln_no,
            }
        )
    with open(out / "jp_psychotropic_carry_limits_law.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, list(law_rows[0].keys()))
        w.writeheader()
        w.writerows(law_rows)
    print(
        "law psychotropic limits",
        len(law_rows),
        Counter(r["schedule"] for r in law_rows),
        "unparsed amounts",
        [r["amount_text"] for r in law_rows if r["amount"] is None],
    )

    # --- MHLW lists that require 輸入確認 regardless of quantity ---
    # Row tables carry items only; list-level facts (title, traveller exception) go to jp_no_quantity_list_meta.csv.
    NQ_FIELDS = [
        "list_id",
        "number",
        "name_ja",
        "name_en",
        "maker",
        "appearance",
        "parse_note",
        "source_id",
        "source_path",
    ]
    nq, meta = [], []
    brain = latest(root, "mhlw-no-quantity-list-brain", "*.pdf")
    with pdfplumber.open(brain) as pdf:
        text = "\n".join(p.extract_text() or "" for p in pdf.pages)
    for m in re.finditer(
        r"^(\d+)\s+(\S+)\s+([A-Z][^\n]*)$", unicodedata.normalize("NFKC", text), re.M
    ):
        nq.append(
            {
                "list_id": "no_quantity_brain_function",
                "number": m.group(1),
                "name_ja": m.group(2),
                "name_en": m.group(3).strip(),
                "source_id": "mhlw-no-quantity-list-brain",
                "source_path": str(brain.relative_to(root)),
            }
        )
    meta.append(
        {
            "list_id": "no_quantity_brain_function",
            "title_ja": "脳機能の向上等を標ぼうする医薬品等に含まれる一部の成分",
            "traveller_exception": "yes",
            "traveller_exception_text": "海外からの入国者が施行規則第218条の2の4第1項の数量以下を国内滞在中の自己の治療に使用する場合は確認不要",
            "source_id": "mhlw-no-quantity-list-brain",
            "source_path": str(brain.relative_to(root)),
        }
    )

    ab = latest(root, "mhlw-no-quantity-list-abortion", "001623209.pdf")
    with pdfplumber.open(ab) as pdf:
        atext = unicodedata.normalize("NFKC", "\n".join(p.extract_text() or "" for p in pdf.pages))
    sec2 = atext[atext.find("2.医師の適切な指導") :]
    for m in re.finditer(r"^\((\d+)\)\s*([^(\n]+)\(([^)\n]+)\)\s*$", sec2, re.M):
        nq.append(
            {
                "list_id": "no_quantity_unapproved_ingredient",
                "number": m.group(1),
                "name_ja": m.group(2).strip(),
                "name_en": m.group(3).replace("RU:486", "").strip(),
                "source_id": "mhlw-no-quantity-list-abortion",
                "source_path": str(ab.relative_to(root)),
            }
        )
    meta.append(
        {
            "list_id": "no_quantity_unapproved_ingredient",
            "title_ja": "医師の適切な指導の下で使用されるべき医薬品(未承認成分)",
            "traveller_exception": "no",
            "traveller_exception_text": "海外からの入国者の例外は規定されていない",
            "source_id": "mhlw-no-quantity-list-abortion",
            "source_path": str(ab.relative_to(root)),
        }
    )
    meta.append(
        {
            "list_id": "no_quantity_product",
            "title_ja": "健康被害が報告された製品(別紙)",
            "traveller_exception": "no",
            "traveller_exception_text": "海外からの入国者の例外は規定されていない",
            "source_id": "mhlw-no-quantity-list-abortion",
            "source_path": str(ab.relative_to(root)),
        }
    )
    sec1 = atext[atext.find("(別紙)") : atext.find("2.医師の適切な指導")]
    MAKER = r"(不明\S*|\S*(?:公司|研究所|有限|PRODUCTS|LIMITED|BHD|\(株\)|堂|厂|中心|工業)\S*)"
    for m in re.finditer(r"^(\d{1,3})\s+(\S.*?)\s+" + MAKER + r"\s+(\S+)\s*$", sec1, re.M):
        nq.append(
            {
                "list_id": "no_quantity_product",
                "number": m.group(1),
                "name_ja": m.group(2).strip(),
                "maker": m.group(3),
                "appearance": m.group(4),
                "source_id": "mhlw-no-quantity-list-abortion",
                "source_path": str(ab.relative_to(root)),
            }
        )
    # Rows the layout breaks (no product name; wrapped cells). Values read from the PDF text
    # (normalized/docs/mhlw-no-quantity-list-abortion__001623209.txt lines 50 and 76-77).
    PRODUCT_FIXES = {
        "11": {
            "name_ja": "",
            "maker": "上海医薬研究所",
            "appearance": "黄色錠剤",
            "parse_note": "manual_fix: product name column is empty in the source",
        },
        "24": {
            "name_ja": "ビー プティート (Be Petite)",
            "maker": "四川省成都武候金花永康工業 / 四川省高新生化研究院",
            "appearance": "乳白色硬カプセル",
            "parse_note": "manual_fix: cells wrap onto the next line in the source",
        },
    }
    nq = [
        r
        for r in nq
        if not (r["list_id"] == "no_quantity_product" and r["number"] in PRODUCT_FIXES)
    ]
    for n, fix in PRODUCT_FIXES.items():
        nq.append(
            {
                "list_id": "no_quantity_product",
                "number": n,
                **fix,
                "source_id": "mhlw-no-quantity-list-abortion",
                "source_path": str(ab.relative_to(root)),
            }
        )
    # Wrapped cells: keep the continuation lines verbatim instead of guessing which column they belong to.
    cont, cur = {}, None
    for line in sec1.split("\n"):
        mm = re.match(r"^(\d{1,3})\s", line)
        if mm:
            cur = mm.group(1)
        elif cur and line.strip() and not line.startswith(("(別紙)", "番号", "No")):
            cont.setdefault(cur, []).append(line.strip())
    for r in nq:
        if (
            r["list_id"] == "no_quantity_product"
            and r["number"] in cont
            and not r.get("parse_note")
        ):
            r["parse_note"] = "wrapped_cells: " + " | ".join(cont[r["number"]])
    missing = sorted(
        set(
            range(1, max(int(r["number"]) for r in nq if r["list_id"] == "no_quantity_product") + 1)
        )
        - {int(r["number"]) for r in nq if r["list_id"] == "no_quantity_product"}
    )
    if missing:
        raise SystemExit(f"no_quantity_product rows not parsed: {missing}")
    nq.sort(key=lambda r: (r["list_id"], int(r["number"])))
    with open(out / "jp_no_quantity_lists.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, NQ_FIELDS, restval="")
        w.writeheader()
        w.writerows(nq)
    with open(out / "jp_no_quantity_list_meta.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, list(meta[0].keys()))
        w.writeheader()
        w.writerows(meta)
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
