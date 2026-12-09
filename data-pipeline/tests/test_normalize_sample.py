"""받아 둔 원본 표본(작은 파일)을 정규화한 결과가 yakgwa_docs의 결과와 같은지 본다."""

import csv
from pathlib import Path

import doc_to_text
import law_to_text
import normalize_mfds
from conftest import FIXTURES

EXPECTED_JP = FIXTURES / "jp" / "expected"
EXPECTED_MFDS = FIXTURES / "mfds" / "expected"


def test_법령_XML이_조문_번호_Markdown으로_바뀐다(jp_sample):
    result = law_to_text.run(jp_sample)

    assert set(result) == {p.stem for p in (EXPECTED_JP / "laws").glob("*.md")}
    for expected in (EXPECTED_JP / "laws").glob("*.md"):
        actual = jp_sample / "normalized" / "laws" / expected.name
        assert actual.read_text(encoding="utf-8") == expected.read_text(encoding="utf-8")


def test_HTML과_PDF가_텍스트로_바뀐다(jp_sample):
    result = doc_to_text.run(jp_sample)

    assert set(result) == {p.name for p in (EXPECTED_JP / "docs").glob("*.txt")}
    for expected in (EXPECTED_JP / "docs").glob("*.txt"):
        actual = jp_sample / "normalized" / "docs" / expected.name
        assert actual.read_text(encoding="utf-8") == expected.read_text(encoding="utf-8")


def test_doc_to_text는_고른_출처만_바꾼다(jp_sample):
    result = doc_to_text.run(jp_sample, only={"customs-1805-ja"})

    assert list(result) == ["customs-1805-ja__1805_jr.txt"]


def _rows(path, drop=("source_path",)):
    with open(path, encoding="utf-8", newline="") as f:
        rows = [{k: v for k, v in r.items() if k not in drop} for r in csv.DictReader(f)]
    return sorted(rows, key=lambda r: tuple(r.values()))  # 표본은 원래 쪽 순서와 다르다


def test_식약처_표본이_정규화_결과와_같다(mfds_sample):
    summary = normalize_mfds.main(mfds_sample)

    assert summary["products"] == 15
    for name in ("mfds_products", "mfds_product_ingredients", "mfds_dosage"):
        actual = _rows(mfds_sample / "normalized" / f"{name}.csv")
        assert actual == _rows(EXPECTED_MFDS / f"{name}.csv"), name


def test_식약처_정규화는_가장_최근_날짜_폴더를_쓴다(mfds_sample):
    for source in ("mfds-permit-list", "mfds-permit-detail", "mfds-main-ingredients"):
        (Path(mfds_sample) / "raw" / source / "2020-01-01").mkdir()  # 더 오래된 빈 폴더

    assert normalize_mfds.main(mfds_sample)["products"] == 15
