"""받아 둔 원본 전체(yakgwa_docs 작업 폴더)로 정규화 결과가 같은지 보는 선택 시험.

YAKGWA_JP_DOCS_DIR가 yakgwa_docs 폴더를 가리킬 때만 돈다(없으면 건너뛴다). 그 폴더는 읽기만 한다:
`raw/`를 임시 작업 폴더에 링크하고 결과는 임시 폴더에 만든 뒤 yakgwa_docs/normalized와 바이트 단위로 비교한다.
인용 332/332와 manifest 해시 일치, 일관성 검사 결과도 같이 본다. 몇십 초 걸린다.
"""

import csv
import json
import os
from pathlib import Path

import consistency_check
import doc_to_text
import law_to_text
import manifest
import normalize_jp_lists
import normalize_mfds
import pytest
import verify_citations

DOCS = os.environ.get("YAKGWA_JP_DOCS_DIR")
pytestmark = [
    pytest.mark.full_docs,
    pytest.mark.skipif(not DOCS, reason="YAKGWA_JP_DOCS_DIR가 없으면 건너뛴다"),
]

JP_CSV = (
    "jp_substances",
    "jp_designated_medical_use_legend",
    "jp_psychotropic_carry_limits",
    "jp_psychotropic_carry_limits_law",
    "jp_no_quantity_lists",
    "jp_no_quantity_list_meta",
)
MFDS_CSV = ("mfds_products", "mfds_ingredients", "mfds_product_ingredients", "mfds_dosage")


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    docs = Path(DOCS)
    work = tmp_path_factory.mktemp("jp-work")
    (work / "raw").symlink_to(docs / "raw", target_is_directory=True)
    law_to_text.run(work)
    doc_to_text.run(work)
    normalize_jp_lists.run(work)
    normalize_mfds.main(work)
    return docs, work


def _same(a, b):
    return a.read_bytes() == b.read_bytes()


def test_법령_Markdown과_안내문_텍스트가_같다(built):
    docs, work = built
    for sub in ("laws", "docs"):
        expected = sorted((docs / "normalized" / sub).iterdir())
        assert expected
        assert sorted(p.name for p in (work / "normalized" / sub).iterdir()) == [
            p.name for p in expected
        ]
        assert [p.name for p in expected if not _same(p, work / "normalized" / sub / p.name)] == []


@pytest.mark.parametrize("name", JP_CSV + MFDS_CSV)
def test_정규화_CSV가_같다(built, name):
    docs, work = built
    assert _same(work / "normalized" / f"{name}.csv", docs / "normalized" / f"{name}.csv")


def test_행_수가_문서의_결과와_같다(built):
    _, work = built

    def n(name):
        with open(work / "normalized" / f"{name}.csv", encoding="utf-8", newline="") as f:
            return sum(1 for _ in csv.DictReader(f))

    assert n("mfds_products") == 42677
    assert n("jp_no_quantity_lists") == 142
    assert n("jp_psychotropic_carry_limits_law") == 82


def test_인용_332건이_모두_원문과_일치한다(built):
    _, work = built
    result = verify_citations.run(work)
    assert (result["verified"], result["total"]) == (332, 332)
    assert result["problems"] == []


def test_받아_둔_원본의_해시가_manifest와_일치한다(built):
    docs, _ = built
    result = manifest.verify(manifest_path(), docs)
    assert result["mismatch"] == [] and result["missing"] == []
    assert result["ok"] == 128


def manifest_path():
    return Path(manifest.__file__).with_name("manifest.json")


def test_일관성_검사_결과가_같다(built, tmp_path):
    docs, _ = built
    out = tmp_path / "consistency.json"
    consistency_check.run(docs / "db" / "jp_rules.sqlite", out)
    assert json.loads(out.read_text(encoding="utf-8")) == json.loads(
        (docs / "review" / "consistency.json").read_text(encoding="utf-8")
    )
