"""Convert downloaded HTML/HTM/PDF guidance into plain text at normalized/docs/<source_id>__<file>.txt.

HTML: main text only (scripts/styles/nav removed), one block per line. PDF: pdfplumber text per page
with '=== page N ===' markers. Encoding is sniffed (customs.go.jp pages are Shift_JIS).
Run: python -I data-pipeline/jp_rules/cli.py doc-to-text
"""

import glob
import html
import pathlib
import re
import unicodedata

import pdfplumber
from lxml import html as lhtml

SKIP_PREFIX = ("egov-", "chembl", "mfds-", "jlt-")


def decode(b):
    m = re.search(rb'charset=["\']?([A-Za-z0-9_-]+)', b[:3000])
    for enc in ([m.group(1).decode()] if m else []) + ["utf-8", "cp932", "shift_jis", "euc-jp"]:
        try:
            return b.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return b.decode("utf-8", "replace")


def html_text(path):
    doc = lhtml.document_fromstring(re.sub(r"^\s*<\?xml[^>]*\?>", "", decode(path.read_bytes())))
    for bad in doc.xpath("//script|//style|//noscript|//header|//footer|//nav"):
        bad.drop_tree()
    main = (
        doc.xpath("//main")
        or doc.xpath(
            "//*[@id='main' or @id='contents' or @id='content' or contains(@class,'l-contentMain')]"
        )
        or [doc]
    )
    if len(main[0].text_content()) < 0.5 * len(
        doc.text_content()
    ):  # partial container: use whole page
        main = [doc]
    lines = []
    for el in main[0].iter():
        if el.tag in (
            "p",
            "li",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "td",
            "th",
            "dt",
            "dd",
            "caption",
            "pre",
        ):
            t = re.sub(r"\s+", " ", el.text_content()).strip()
            if el.tag in ("td", "th") and el.getparent() is not None:
                continue  # rows handled below
            if t:
                lines.append(
                    (
                        "#" * int(el.tag[1]) + " "
                        if el.tag[0] == "h" and el.tag[1:].isdigit()
                        else ""
                    )
                    + t
                )
        if el.tag == "tr":
            cells = [
                re.sub(r"\s+", " ", c.text_content()).strip() for c in el if c.tag in ("td", "th")
            ]
            if any(cells):
                lines.append("| " + " | ".join(cells) + " |")
        if el.tag == "a" and el.get("href", "").lower().endswith(
            (".pdf", ".xlsx", ".xls", ".docx")
        ):
            lines.append(
                f"[link] {re.sub(r'\s+', ' ', el.text_content()).strip()} -> {el.get('href')}"
            )
    out, prev = [], None
    for ln in lines:  # nested blocks repeat text; drop consecutive duplicates
        ln = unicodedata.normalize("NFKC", html.unescape(ln))
        if ln != prev:
            out.append(ln)
        prev = ln
    return "\n".join(out)


def pdf_text(path):
    parts = []
    with pdfplumber.open(path) as pdf:
        for i, page in enumerate(pdf.pages, 1):
            parts.append(f"=== page {i} ===")
            parts.append(unicodedata.normalize("NFKC", page.extract_text() or ""))
    return "\n".join(parts)


def run(root, only=None):
    """raw/*/*/ 아래 HTML·PDF를 normalized/docs/<source_id>__<파일>.txt로 바꾼다.

    only가 있으면 그 source_id만 바꾼다. {출력 파일 이름: 글자 수}를 돌려준다(실패는 FAIL로 출력).
    """
    root = pathlib.Path(root)
    out = root / "normalized" / "docs"
    out.mkdir(parents=True, exist_ok=True)
    result = {}
    for f in sorted(glob.glob(str(root / "raw" / "*" / "*" / "*"))):
        p = pathlib.Path(f)
        sid = p.parent.parent.name
        if sid.startswith(SKIP_PREFIX) or p.suffix.lower() not in (".html", ".htm", ".pdf"):
            continue
        if only is not None and sid not in only:
            continue
        try:
            text = pdf_text(p) if p.suffix.lower() == ".pdf" else html_text(p)
        except Exception as e:
            print("FAIL", p, e)
            continue
        dst = out / f"{sid}__{p.stem}.txt"
        dst.write_text(
            f"source_id: {sid}\nsource_path: {p.relative_to(root)}\n\n{text}\n", encoding="utf-8"
        )
        result[dst.name] = len(text)
    return result
