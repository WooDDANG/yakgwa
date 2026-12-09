import datetime

import normalize_jp_lists as nj
import openpyxl
import pytest


def test_clean은_전각을_바꾸고_빈_표시를_비운다():
    assert nj.clean("  Ａ　Ｂ\n c ") == "A B c"
    assert [nj.clean(v) for v in (None, "-", "―", "None")] == ["", "", "", ""]


def test_엑셀_날짜는_일련번호와_날짜_모두_ISO로_바꾼다():
    assert nj.excel_date(datetime.datetime(2024, 3, 5, 9)) == "2024-03-05"
    assert nj.excel_date(45000) == "2023-03-15"
    assert nj.excel_date("") == ""
    assert nj.excel_date("令和5年") == "令和5年"


@pytest.mark.parametrize(("raw", "want"), [("12.0", "12"), (7, "7"), ("A-1", "A-1")])
def test_번호는_정수로_맞춘다(raw, want):
    assert nj.num(raw) == want


def test_table은_머리글_행_아래만_시트별로_읽는다(tmp_path):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "個別"
    ws.append(["제목 줄"])
    ws.append(["省令番号", "名称"])
    ws.append([1, "物質A"])
    ws.append([None, None])
    ws.append([2, "物質B"])
    other = wb.create_sheet("無関係")
    other.append(["省令番号", "名称"])
    other.append([9, "除外"])
    path = tmp_path / "x.xlsx"
    wb.save(path)

    rows = list(nj.table(path, "省令番号", lambda s: "個別" in s))

    assert [(s, i, d["名称"]) for s, i, d in rows] == [("個別", 3, "物質A"), ("個別", 5, "物質B")]


def test_latest는_가장_최근_날짜_폴더의_파일을_고른다(tmp_path):
    for d in ("2026-01-01", "2026-12-09"):
        (tmp_path / "raw" / "s" / d).mkdir(parents=True)
        (tmp_path / "raw" / "s" / d / "a.xlsx").write_bytes(b"")

    assert nj.latest(tmp_path, "s", "*.xlsx").parent.name == "2026-12-09"
    with pytest.raises(FileNotFoundError):
        nj.latest(tmp_path, "none")
