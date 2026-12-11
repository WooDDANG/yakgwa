"""가상 변경 평가(evaluation/synthetic)의 자료와 저장된 채점이 맞는가."""

from __future__ import annotations

import tomllib
from collections import Counter
from pathlib import Path

import pytest

from evaluation.synthetic import ablate_logic_types, build, score, score_parts
from evaluation.synthetic.answers import read_lines

HERE = Path(build.__file__).resolve().parent
RESULTS = HERE / "results"
CASES = build.load_cases()


def test_every_case_has_its_expectations():
    ids = [case["id"] for case in CASES]
    parts = tomllib.loads((HERE / "parts.toml").read_text(encoding="utf-8"))
    assert len(ids) == len(set(ids)) == 23
    assert list(parts) and set(parts) == set(ids)


@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])
def test_the_stored_page_is_the_base_page_with_the_listed_edits(case, tmp_path, monkeypatch):
    stored = (HERE / "pages" / f"{case['id']}.html").read_bytes()
    monkeypatch.setattr(build, "PAGES", tmp_path)
    built, _ = build.build(case)
    assert built.read_bytes() == stored


@pytest.mark.parametrize(
    ("folder", "verdicts", "parts"),
    [
        ("1-before-fixes-2026-12-10", (48, 19, 2), (69, 64, 24, 58)),
        ("2-first-fixes-2026-12-10", (49, 17, 3), (69, 66, 24, 60)),
        ("3-main-with-fixes-2026-12-11", (54, 15, 0), (69, 61, 57, 60)),
        ("5-cut-off-and-units-2026-12-11", None, (29, 29, 27, 27)),
    ],
)
def test_stored_answers_score_as_the_readme_says(folder, verdicts, parts):
    answers = read_lines(RESULTS / folder / "answers.jsonl")
    totals = score_parts.totals(score_parts.score_all(answers))
    assert tuple(right for right, _ in totals.values()) == parts
    if verdicts:
        count = Counter(row["verdict"] for row in score.grade_all(answers))
        assert (count["PASS"], count["SAFE"], count["FAIL"]) == verdicts


def test_the_logic_type_comparison_reads_from_the_stored_answers():
    rows = read_lines(RESULTS / "4-logic-type-question-2026-12-11" / "pairs.jsonl")
    text = ablate_logic_types.summary(rows)
    assert "| 가장 긴 답(토큰) | 23,866 | 12,881 |" in text
    assert "21쌍 중 17쌍에서 질문을 넣은 답이 길다. 전체 1.8배." in text
