"""걸러진 구간(llm_dismissed)의 확인용 표본(#369): 재현성, 경계, 다른 항목에 주는 영향 없음."""

import copy
import json

import pytest
from test_contracts import errors

from checker.sampling import DEFAULT_SAMPLE_SIZE, mark_dismissed_samples, sample_size_from


def dismissed(n: int) -> list[dict]:
    return [
        {
            "source_id": f"src-{i}",
            "source_url": f"https://example.org/{i}",
            "checks": {"quote_found": True},
            "llm": {"quote": f"인용 {i}", "summary_ko": f"요약 {i}"},
        }
        for i in range(n)
    ]


def report(n: int, run: str = "2026-12-08T00-00-00Z") -> dict:
    return {
        "report_id": run,
        "checked_at": "2026-12-08T00:00:00Z",
        "sources_checked": 1,
        "summary": {"needs_review": 2, "llm_dismissed": n},
        "changes": [{"op": "REMOVE", "rule_id": "r"}],
        "needs_review": [
            {"type": "TEXT_CHANGED", "source_id": "a"},
            {"type": "UNCLEAR", "source_id": "b"},
        ],
        "llm_dismissed": dismissed(n),
        "source_alerts": [],
    }


def marked(result: dict) -> list[int]:
    return [i for i, item in enumerate(result["llm_dismissed"]) if item.get("sample") is True]


def test_picks_the_configured_number_and_marks_only_those():
    result = mark_dismissed_samples(report(10), "run-1", 3)
    assert len(marked(result)) == 3
    for item in result["llm_dismissed"]:
        assert item.get("sample") in (True, None)  # 표본이 아닌 항목에는 필드가 없다


def test_unsampled_items_are_unchanged():
    before = report(10)
    after = mark_dismissed_samples(copy.deepcopy(before), "run-1", 3)
    for old, new in zip(before["llm_dismissed"], after["llm_dismissed"], strict=True):
        assert {k: v for k, v in new.items() if k != "sample"} == old


def test_same_run_id_and_input_give_the_same_sample():
    first = marked(mark_dismissed_samples(report(10), "run-1", 3))
    second = marked(mark_dismissed_samples(report(10), "run-1", 3))
    assert first == second


def test_sample_does_not_depend_on_item_order():
    forward = report(10)
    backward = report(10)
    backward["llm_dismissed"].reverse()
    a = mark_dismissed_samples(forward, "run-1", 3)["llm_dismissed"]
    b = mark_dismissed_samples(backward, "run-1", 3)["llm_dismissed"]
    key = lambda items: sorted(i["source_id"] for i in items if i.get("sample"))  # noqa: E731
    assert key(a) == key(b)


def test_different_run_ids_can_pick_different_samples():
    picks = {tuple(marked(mark_dismissed_samples(report(20), f"run-{n}", 3))) for n in range(8)}
    assert len(picks) > 1


@pytest.mark.parametrize(
    ("count", "size", "expected"),
    [(0, 3, 0), (1, 3, 1), (2, 3, 2), (3, 3, 3), (4, 3, 3), (5, 0, 0)],
)
def test_sample_size_boundaries(count, size, expected):
    result = mark_dismissed_samples(report(count), "run-1", size)
    assert len(marked(result)) == expected


def test_all_are_samples_when_fewer_than_the_size():
    result = mark_dismissed_samples(report(2), "run-1", 5)
    assert marked(result) == [0, 1]


def test_no_dismissed_items_is_fine():
    result = mark_dismissed_samples(report(0), "run-1", 3)
    assert result["llm_dismissed"] == []


def test_sampling_does_not_change_review_items_or_other_results():
    before = report(10)
    after = mark_dismissed_samples(copy.deepcopy(before), "run-1", 3)
    for key in ("changes", "needs_review", "summary", "source_alerts"):
        assert after[key] == before[key]
    assert len(after["needs_review"]) == 2
    assert len(after["llm_dismissed"]) == len(before["llm_dismissed"])


def test_marked_result_matches_the_contract_and_plain_one_too():
    assert errors("check-result", mark_dismissed_samples(report(10), "run-1", 3)) == []
    assert errors("check-result", report(10)) == []


def test_sample_field_must_be_boolean():
    bad = report(1)
    bad["llm_dismissed"][0]["sample"] = "yes"
    assert errors("check-result", bad) != []


def test_result_is_json_serialisable():
    json.dumps(mark_dismissed_samples(report(5), "run-1", 3))


@pytest.mark.parametrize(
    ("environ", "expected"),
    [
        ({}, DEFAULT_SAMPLE_SIZE),
        ({"AI_DISMISSED_SAMPLE_SIZE": ""}, DEFAULT_SAMPLE_SIZE),
        ({"AI_DISMISSED_SAMPLE_SIZE": "5"}, 5),
        ({"AI_DISMISSED_SAMPLE_SIZE": "0"}, 0),
    ],
)
def test_sample_size_setting(environ, expected):
    assert sample_size_from(environ) == expected


@pytest.mark.parametrize("value", ["-1", "abc", "1.5"])
def test_invalid_sample_size_setting_is_rejected(value):
    with pytest.raises(ValueError, match="AI_DISMISSED_SAMPLE_SIZE"):
        sample_size_from({"AI_DISMISSED_SAMPLE_SIZE": value})


@pytest.mark.parametrize("command", ["cmd_run", "cmd_replay"])
def test_the_cli_rejects_a_malformed_sample_size_before_fetching(monkeypatch, capsys, command):
    """점검기를 직접 돌릴 때도 수집·모델 호출 전에 설정 오류를 알린다(인자를 읽기 전에 끝난다)."""
    from types import SimpleNamespace

    from checker import __main__ as cli

    monkeypatch.setenv("AI_DISMISSED_SAMPLE_SIZE", "-1")
    assert getattr(cli, command)(SimpleNamespace()) == 2
    assert "AI_DISMISSED_SAMPLE_SIZE" in capsys.readouterr().err
