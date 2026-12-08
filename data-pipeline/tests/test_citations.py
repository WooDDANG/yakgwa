import json
from pathlib import Path

import verify_citations


def _basis(quote, **kw):
    return {
        "basis_id": "t1",
        "file": "normalized/laws/x.md",
        "line_start": 2,
        "line_end": 2,
        "quote": quote,
        **kw,
    }


def _root(tmp_path, body):
    f = tmp_path / "normalized" / "laws" / "x.md"
    f.parent.mkdir(parents=True)
    f.write_text(body, encoding="utf-8")
    return tmp_path


def test_공백과_전각_반각_차이를_무시하고_일치한다(tmp_path):
    root = _root(tmp_path, "## 第１条\n(1) 麻薬を 輸入\nしてはならない。\n")

    [r] = verify_citations.verify_all([_basis("麻薬を輸入 してはならない。")], root)

    assert (r["quote_verified"], r["found_line"], r["note"]) == (1, 2, "")


def test_원문에_없는_인용은_통과하지_못한다(tmp_path):
    root = _root(tmp_path, "## 第1条\n(1) 麻薬を輸入する。\n")

    [r] = verify_citations.verify_all([_basis("大麻を輸出する。")], root)

    assert r["quote_verified"] == 0
    assert r["note"] == "quote not found in file"


def test_파일이_없거나_인용이_너무_짧으면_통과하지_못한다(tmp_path):
    root = _root(tmp_path, "abc\n")

    missing, short = verify_citations.verify_all(
        [_basis("x" * 10, file="normalized/laws/none.md"), _basis("abc")], root
    )

    assert (missing["note"], short["note"]) == ("file not found", "quote too short")


def test_줄_번호가_5줄_넘게_어긋나면_통과하되_알린다(tmp_path):
    root = _root(tmp_path, "\n".join(["가나다라"] * 20 + ["찾는 문장입니다"]) + "\n")

    [r] = verify_citations.verify_all([_basis("찾는 문장입니다", line_start=2, line_end=2)], root)

    assert r["quote_verified"] == 1 and r["found_line"] == 21
    assert "found at 21" in r["note"]


def test_요약은_통과_수와_문제_목록을_준다(tmp_path):
    root = _root(tmp_path, "하나둘셋넷\n")
    results = verify_citations.verify_all(
        [_basis("하나둘셋넷", line_start=1, line_end=1), _basis("없는 문장입니다", basis_id="t2")],
        root,
    )

    summary = verify_citations.summarize(results)

    assert (summary["total"], summary["verified"]) == (2, 1)
    assert summary["problems"] == ["t2 (normalized/laws/x.md): quote not found in file"]


def test_커밋된_근거_목록은_332건이고_작업_폴더_기준_경로를_쓴다():
    bases = json.loads(verify_citations.BASES.read_text(encoding="utf-8"))

    assert len(bases) == 332
    assert len({b["basis_id"] for b in bases}) == 332
    assert all(b["file"].startswith(("normalized/", "raw/")) for b in bases)
    assert all(not Path(b["file"]).is_absolute() for b in bases)
