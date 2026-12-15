"""출처 점검 내역: 점검기 분류는 그대로 옮기고, 모델이 쓴 번역은 코드로 검사한다."""

import json
from pathlib import Path

from jsonschema import Draft202012Validator

from checker.pipeline import Outcome
from checker.source_checks import build_source_checks, grounded
from llm.client import LlmAnswer, LlmError

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "contracts" / "source-check-summary.schema.json").read_text(
        encoding="utf-8"
    )
)
HASH_A, HASH_B = "a" * 64, "b" * 64


def hunk(removed, added):
    return {
        "op": "replace",
        "removed": removed,
        "added": added,
        "context_before": [],
        "context_after": [],
    }


class Model:
    def __init__(self, translations=(), summaries=(), title=""):
        self.data = {
            "translations": list(translations),
            "summaries": list(summaries),
            "title": title,
        }
        self.prompt = ""
        self.calls = 0

    def complete_json(self, messages, name, schema, max_tokens=0):
        self.calls += 1
        self.prompt = messages[-1]["content"]
        return LlmAnswer(self.data, "fake", "fake")


class Down:
    def complete_json(self, *args, **kwargs):
        raise LlmError("시간 초과")


def outcomes():
    return [
        Outcome(
            "mhlw",
            "https://x",
            "changed",
            hunks=[
                hunk(["Up to 1 month supply"], ["Up to 2 month supply"]),
                hunk(["See below."], ["Please see below."]),
                hunk([], ["Carry a prescription copy."]),
            ],
        ),
        Outcome("ncd", "https://y", "unchanged"),
    ]


def entry(removed, added, **extra):
    return {"source_id": "mhlw", "change": {"removed": removed, "added": added}, **extra}


def report():
    return {
        "changes": [],
        "llm_dismissed": [
            entry(
                ["See below."],
                ["Please see below."],
                llm={"kind": "WORDING_ONLY", "summary_ko": "문구만 바뀜"},
            )
        ],
        "needs_review": [
            entry(
                [],
                ["Carry a prescription copy."],
                type="NEW_CONDITION_TYPE",
                llm={"kind": "NEW_RULE", "summary_ko": "서류 조건"},
            ),
            entry(
                ["Up to 1 month supply"],
                ["Up to 2 month supply"],
                type="UNCLEAR",
                llm={"kind": "VALUE_CHANGED", "summary_ko": "기간이 늘었다"},
            ),
        ],
    }


SNAPSHOTS = [{"source_id": "mhlw", "previous_hash": HASH_A, "new_hash": HASH_B}]


def test_an_answer_about_unchanged_text_does_not_hide_the_classification():
    """같은 구간에서 옆 글을 인용해 넘긴 답(종류 NEW_RULE)이 '문구만 바뀜' 분류를 덮지 않는다."""
    given = report()
    beside = {"kind": "NEW_RULE", "summary_ko": "옆 글"}
    given["llm_dismissed"].append(entry(["See below."], ["Please see below."], llm=beside))
    mhlw = build_source_checks(outcomes(), given, SNAPSHOTS)[0][0]
    assert [f["kind"] for f in mhlw["findings"]] == [
        "NEEDS_REVIEW",
        "WORDING_ONLY",
        "NEEDS_REVIEW",
    ]


def test_classification_and_texts_come_from_the_checker_and_validate_against_the_contract():
    sources = build_source_checks(outcomes(), report(), SNAPSHOTS)[0]

    Draft202012Validator(SCHEMA).validate({"run_id": "r", "sources": sources})
    mhlw, ncd = sources
    assert [(f["kind"], f["apply_mode"]) for f in mhlw["findings"]] == [
        ("NEEDS_REVIEW", None),
        ("WORDING_ONLY", None),
        ("NEEDS_REVIEW", "CODE_REQUIRED"),
    ]
    assert mhlw["findings"][0]["previous_text"] == "Up to 1 month supply"
    assert mhlw["findings"][2]["previous_text"] is None
    assert (mhlw["previous_hash"], mhlw["current_hash"]) == (HASH_A, HASH_B)
    # 변경이 없던 출처도 목록에 남는다
    assert ncd["status"] == "unchanged" and ncd["findings"] == []


def test_the_model_translation_is_kept_only_when_its_numbers_exist_in_the_source():
    model = Model(
        translations=[
            {"id": 1, "ko": "최대 2개월분"},
            {"id": 2, "ko": "아래를 참고하세요."},
            {"id": 3, "ko": "처방전 사본 3부를 지니세요."},  # 원문에 없는 3
        ],
        summaries=[{"source_id": "mhlw", "ko": "허용 기간이 1개월분에서 2개월분으로 늘었습니다."}],
    )

    mhlw = build_source_checks(outcomes(), report(), SNAPSHOTS, model)[0][0]

    assert [f["current_text_ko"] for f in mhlw["findings"]] == [
        "최대 2개월분",
        "아래를 참고하세요.",
        None,
    ]
    assert mhlw["summary_ko"] == "허용 기간이 1개월분에서 2개월분으로 늘었습니다."
    assert model.calls == 1


def test_an_invented_number_drops_the_summary_and_a_down_model_only_empties_translations():
    invented = Model(summaries=[{"source_id": "mhlw", "ko": "허용 기간이 5개월분으로 늘었습니다."}])
    sources, _ = build_source_checks(outcomes(), report(), SNAPSHOTS, invented)
    assert sources[0]["summary_ko"] is None

    down = build_source_checks(outcomes(), report(), SNAPSHOTS, Down())[0][0]
    assert down["summary_ko"] is None
    assert len(down["findings"]) == 3
    assert all(f["current_text_ko"] is None for f in down["findings"])


def test_rule_changes_are_shown_by_their_source_quote_with_a_data_apply_mode():
    rep = {
        "changes": [
            {
                "op": "UPDATE",
                "source_id": "mhlw",
                "source_quote": "Up to 2 month supply",
                "llm_summary_ko": "기간이 늘었다",
            }
        ],
        "llm_dismissed": [],
        "needs_review": [],
    }
    mhlw = build_source_checks(outcomes()[:1], rep, SNAPSHOTS)[0][0]

    assert [(f["kind"], f["apply_mode"], f["current_text"]) for f in mhlw["findings"]] == [
        ("VALUE_CHANGED", "DATA", "Up to 2 month supply")
    ]


def test_grounded_reads_fullwidth_digits_and_rejects_empty_text():
    assert grounded("2개월분", "Up to ２ month")
    assert not grounded("", "x")
    assert not grounded("3개월분", "Up to 2 month")


def test_the_title_comes_from_the_same_call_and_is_checked():
    def title_of(text):
        model = Model(title=text)
        title = build_source_checks(outcomes(), report(), SNAPSHOTS, model)[1]
        assert model.calls == 1
        assert "NEEDS_REVIEW" not in model.prompt and "VALUE_CHANGED" not in model.prompt
        return title

    assert title_of("허용 기간이 2개월분으로 늘었습니다") == "허용 기간이 2개월분으로 늘었습니다"
    assert title_of("허용 기간이 5개월분으로 늘었습니다") is None
    assert title_of("NEEDS_REVIEW 항목이 있습니다") is None
    assert build_source_checks(outcomes(), report(), SNAPSHOTS)[1] is None
    leaked = Model(summaries=[{"source_id": "mhlw", "ko": "VALUE_CHANGED 변경입니다."}])
    assert build_source_checks(outcomes(), report(), SNAPSHOTS, leaked)[0][0]["summary_ko"] is None
