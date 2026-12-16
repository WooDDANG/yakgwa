"""평가 정답표(evaluation/cases.toml)가 지금의 코드 단계와 맞는지 확인한다(네트워크·모델 없음).

코드 단계(본문 추출·정규화·줄 비교)가 바뀌어 '바뀐 구간'이 달라지면 정답표가 엉뚱한 구간을
가리킬 수 있다. 그러면 여기서 실패하므로 정답표를 다시 맞춘다.
"""

import tomllib
from collections import Counter

from checker.pipeline import analyze
from checker.source_directory import default_directory
from checker.triage import build_items
from evaluation.run import HERE, label_parts, read_page


def test_every_answer_key_entry_points_at_exactly_one_changed_part():
    cases = tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]
    labels = Counter()
    for case in cases:
        source = default_directory().resolve(case["source"]).collection
        old = analyze(source, read_page(case["old"]), None)
        outcome = analyze(source, read_page(case["new"]), old.lines, "", old.rows)
        parts = label_parts(case, build_items(outcome, None))  # 맞지 않으면 SystemExit
        labels.update(part["label"] for part in parts.values())
    assert labels == {"RULE": 11, "NOISE": 45, "EITHER": 25}
