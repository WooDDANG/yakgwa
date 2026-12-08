"""Convert e-Gov law XML (raw/egov-*/<date>/*.xml) into citable Markdown in normalized/laws/<source_id>.md.

Each article becomes '## 第N条' with paragraphs '(N)' and items '  - 一 ...'; appended tables (別表)
are rendered row by row. Run: python -I data-pipeline/jp_rules/cli.py law-to-text
"""

import glob
import json
import pathlib
import re

from lxml import etree


def text(el):
    """Text content without ruby readings (<Rt>)."""
    if el is None:
        return ""
    parts = []
    for node in el.iter():
        if node.tag == "Rt":
            continue
        if node.text and node.getparent() is not None and node.getparent().tag == "Rt":
            continue
        if node.text and node.tag != "Rt":
            parts.append(node.text)
        if node.tail and node is not el:
            parts.append(node.tail)
    return re.sub(r"\s*\n\s*", "", "".join(parts)).strip()


def render_items(parent, depth, out):
    for item in parent:
        tag = item.tag
        if tag in ("Item", "Subitem1", "Subitem2", "Subitem3", "Subitem4"):
            title = text(item.find(f"{tag}Title"))
            sent = text(item.find(f"{tag}Sentence"))
            out.append(f"{'  ' * depth}- {title} {sent}".rstrip())
            render_items(item, depth + 1, out)


def render_article(a, out):
    cap = text(a.find("ArticleCaption"))
    out.append(f"\n## {text(a.find('ArticleTitle'))} {cap}".rstrip())
    for p in a.findall("Paragraph"):
        num = p.get("Num")
        out.append(f"({num}) {text(p.find('ParagraphSentence'))}")
        render_items(p, 1, out)
        for t in p.iter(
            "Table"
        ):  # tables embedded in paragraphs/items (e.g. 施行規則 quantity tables)
            render_table(t, out)


def render_table(t, out):
    for row in t.iter("TableRow"):
        cells = [text(c).replace("\n", " ") for c in row.findall("TableColumn")]
        out.append("| " + " | ".join(cells) + " |")


def convert(root, path, source_id):
    root = pathlib.Path(root)
    out_dir = root / "normalized" / "laws"
    law = etree.parse(str(path)).getroot()
    body = law.find("LawBody")
    out = [f"# {text(body.find('LawTitle'))}", f"law_num: {text(law.find('LawNum'))}"]
    rev = sorted(path.parent.glob("*.revisions.json"))
    if rev:
        r = json.loads(rev[0].read_text(encoding="utf-8"))
        cur = next(
            (
                x
                for x in r.get("revisions", [])
                if x.get("current_revision_status") == "CurrentEnforced"
            ),
            None,
        )
        if cur:
            out.append(
                f"revision: {cur['law_revision_id']} (enforced {cur['amendment_enforcement_date']})"
            )
    out.append(f"source: {path.relative_to(root)}")
    mp = body.find("MainProvision")
    if mp is not None and mp.find("Paragraph") is not None:  # orders without articles
        out.append("\n## 本則")
        for p in mp.findall("Paragraph"):
            out.append(f"({p.get('Num')}) {text(p.find('ParagraphSentence'))}")
            render_items(p, 1, out)
    for el in body.iter():
        if el.tag == "Article" and el.getparent().tag != "SupplProvision":
            render_article(el, out)
        elif el.tag in ("AppdxTable", "AppdxNote", "Appdx"):
            out.append(
                f"\n## {text(el.find(el.tag + 'Title'))} {text(el.find('RelatedArticleNum'))}".rstrip()
            )
            for t in el.iter("Table"):
                render_table(t, out)
            for it in el.findall("Item"):
                out.append(f"- {text(it.find('ItemTitle'))} {text(it.find('ItemSentence'))}")
                render_items(it, 1, out)
            for p in el.iter("Sentence"):
                if p.getparent().tag in ("Remarks", "Remark"):
                    out.append(text(p))
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / f"{source_id}.md").write_text("\n".join(out) + "\n", encoding="utf-8")
    return len(out)


def run(root):
    """raw/egov-*/<날짜>/*.xml을 모두 normalized/laws/<source_id>.md로 바꾼다. {source_id: 줄 수}를 돌려준다."""
    root = pathlib.Path(root)
    result = {}
    for xml in sorted(glob.glob(str(root / "raw" / "egov-*" / "*" / "*.xml"))):
        p = pathlib.Path(xml)
        sid = p.parent.parent.name
        result[sid] = convert(root, p, sid)
    return result
