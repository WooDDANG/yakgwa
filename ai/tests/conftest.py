import json
from pathlib import Path

import pytest

from checker.config import load_sources
from checker.rules import load_rules
from checker.tables import controlled_substances_from_cells, parse_table

FIXTURES = Path(__file__).parent / "fixtures"
PAGES = FIXTURES / "pages"
SAMPLE_RULES = Path(__file__).parents[1] / "examples" / "rules-jp-sample.json"


@pytest.fixture(scope="session")
def sources():
    return {s.id: s for s in load_sources()}


@pytest.fixture(scope="session")
def page():
    """보관본(Wayback Machine 원문) 읽기: page("ncd_en_2024-07-12")."""

    def _read(name: str) -> bytes:
        return (PAGES / f"{name}.html").read_bytes()

    return _read


@pytest.fixture(scope="session")
def pdf():
    """시험용 PDF 원문: pdf("ncd_list_2024-12-12")."""

    def _read(name: str) -> bytes:
        return (FIXTURES / "pdfs" / f"{name}.pdf").read_bytes()

    return _read


@pytest.fixture(scope="session")
def table_fixture():
    """보관본 PDF에서 읽어 둔 표 칸: table_fixture("2023-08") → {"cells", "frame", ...}."""

    def _read(label: str) -> dict:
        path = FIXTURES / "tables" / f"ncd_list_{label}.json"
        return json.loads(path.read_text(encoding="utf-8"))

    return _read


@pytest.fixture(scope="session")
def edition(table_fixture, pdf):
    """판별 통제물질 목록 TableParse. "2024-12"는 실제 PDF를 읽는다."""
    cache = {}

    def _parse(label: str):
        if label not in cache:
            if label == "2024-12":
                raw = pdf("ncd_list_2024-12-12")
                cache[label] = parse_table("ncd_controlled_substances", raw)
            else:
                data = table_fixture(label)
                cache[label] = controlled_substances_from_cells(data["cells"], data["frame"])
        return cache[label]

    return _parse


@pytest.fixture(scope="session")
def sample_rules():
    return load_rules(SAMPLE_RULES)
