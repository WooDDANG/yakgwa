"""평가 실행기: 답이 잘린 묶음을 기록하고 반으로 나눠 부르며, 다시 채점할 때도 같은 자리에서
나눈다(네트워크 없음, 가짜 모델).
"""

import json
import re
from functools import partial

import httpx

from checker.pipeline import analyze
from checker.triage import ask_in_halves, build_items
from evaluation.run import Answers, markdown, read_page, score
from llm.client import BACKUP, PRIMARY, Budget, LlmClient, ResponseCache


def finding(change: int) -> dict:
    return {
        "change": change,
        "kind": "NOT_A_RULE",
        "condition_type": "NONE",
        "ingredient": "",
        "applies_to": "",
        "old_value": "",
        "new_value": "",
        "unit": "",
        "effective_from": "",
        "quote": "",
        "summary_ko": "요약",
    }


def verbose_nemotron(tmp_path, most=4):
    """바뀐 구간이 most곳보다 많으면 답이 잘리는 가짜 Nemotron(평가처럼 예비 모델 없음)."""
    asked = []

    def handler(request):
        body = json.loads(request.content)
        user = body["messages"][1]["content"]
        changes = [int(n) for n in re.findall(r"^Change (\d+)", user, re.M)]
        asked.append(changes)
        cut = len(changes) > most
        content = "" if cut else json.dumps({"items": [finding(n) for n in changes]})
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "provider": "Nvidia",
                "choices": [
                    {"message": {"content": content}, "finish_reason": "length" if cut else "stop"}
                ],
                "usage": {"prompt_tokens": 2900, "completion_tokens": 24000 if cut else 9000},
            },
        )

    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", 10, today="2026-12-03"),
        ResponseCache(tmp_path / "cache"),
        models=(PRIMARY,),
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
    )
    return client, asked


def case_b(sources):
    """사례 B(후생노동성 개인 수입, 일본어 8곳): 2026-12-02에 Nemotron의 답이 잘린 묶음."""
    source = sources["mhlw-personal-import-ja"]
    old = analyze(source, read_page("mhlw_tp_2020-04-09"), None)
    outcome = analyze(source, read_page("mhlw_tp_2020-11-18"), old.lines, "", old.rows)
    return source, build_items(outcome, None)


def test_cut_off_batch_is_recorded_split_and_replayed_offline(tmp_path, sources):
    source, items = case_b(sources)
    assert len(items) == 8
    folder = tmp_path / "answers"
    client, asked = verbose_nemotron(tmp_path)
    live = Answers("nemotron", client, folder=folder)
    pieces = ask_in_halves(items, partial(live, "B", source, 1))
    assert asked == [[1, 2, 3, 4, 5, 6, 7, 8], [1, 2, 3, 4], [5, 6, 7, 8]]
    assert [p.label for p in pieces] == ["a", "b"] and all(p.answer for p in pieces)
    saved = sorted(path.name for path in (folder / "nemotron").iterdir())
    assert saved == ["B-1.json", "B-1a.json", "B-1b.json"]
    marker = json.loads((folder / "nemotron" / "B-1.json").read_text(encoding="utf-8"))
    assert marker["cut_off"] is True and "data" not in marker
    assert (marker["requests"], marker["completion_tokens"]) == (1, 24000)

    # 다시 채점: 요청 없이 같은 자리에서 나눈다
    offline = Answers("nemotron", None, folder=folder)
    again = ask_in_halves(items, partial(offline, "B", source, 1))
    assert [(p.label, p.answer.data) for p in again] == [(p.label, p.answer.data) for p in pieces]
    assert [bool(call.get("cut_off")) for call in offline.calls] == [True, False, False]
    assert len(asked) == 3


def test_checker_setup_uses_the_backup_answer_for_a_cut_off_batch(tmp_path, sources):
    # 점검기처럼 주 모델의 답이 잘리면 예비 모델이 같은 묶음에 답한다(--fallback, 오프라인)
    source, items = case_b(sources)
    folder = tmp_path / "answers"
    cut = {"cut_off": True, "model": PRIMARY.id, "prompt_tokens": 2900, "completion_tokens": 24000}
    answer = {
        "model": BACKUP.id,
        "served_by": f"{BACKUP.id} @ Baidu",
        "prompt_tokens": 2912,
        "completion_tokens": 6837,
        "data": {"items": [finding(n) for n in range(1, 9)]},
    }
    for model, record in (("nemotron", cut), ("ernie", answer)):
        (folder / model).mkdir(parents=True)
        (folder / model / "B-1.json").write_text(json.dumps(record), encoding="utf-8")
    combined = Answers("nemotron", None, "ernie", folder=folder)
    (piece,) = ask_in_halves(items, partial(combined, "B", source, 1))
    assert piece.label == "" and piece.answer.model == BACKUP.id
    assert combined.notes == ["B-1: ernie의 답을 씀"]
    assert [call["model"] for call in combined.calls] == [PRIMARY.id, BACKUP.id]


def test_live_run_ignores_saved_answers_and_reports_zero_cached(tmp_path, sources):
    source, items = case_b(sources)
    folder = tmp_path / "answers"
    old = {
        "model": PRIMARY.id,
        "served_by": "옛 답",
        "data": {"items": [finding(n) for n in range(1, 9)]},
    }
    (folder / "nemotron").mkdir(parents=True)
    (folder / "nemotron" / "B-1.json").write_text(json.dumps(old), encoding="utf-8")
    client, asked = verbose_nemotron(tmp_path, most=8)
    live = Answers("nemotron", client, folder=tmp_path / "new")
    (piece,) = ask_in_halves(items, partial(live, "B", source, 1))
    assert len(asked) == 1 and piece.answer.served_by != "옛 답"  # 저장된 답이 있어도 새로 부른다
    assert not piece.answer.cached and client.usage.cached == 0
    # 이미 있는 답 파일은 그대로다
    assert json.loads((folder / "nemotron" / "B-1.json").read_text(encoding="utf-8")) == old

    totals = score({"rows": [], "calls": live.calls, "offline": False})
    assert (totals["mode"], totals["cached"], totals["requests"]) == ("live", 0, 1)
    report = markdown({"model": "m", "rows": [], "notes": []}, {**totals, "review_load": None})
    assert "캐시에서 온 답 0회(모두 새 호출)" in report


def test_offline_run_reports_replay_mode(tmp_path, sources):
    source, items = case_b(sources)
    folder = tmp_path / "answers"
    client, _ = verbose_nemotron(tmp_path, most=8)
    live = Answers("nemotron", client, folder=folder)
    ask_in_halves(items, partial(live, "B", source, 1))
    offline = Answers("nemotron", None, folder=folder)
    ask_in_halves(items, partial(offline, "B", source, 1))
    totals = score({"rows": [], "calls": offline.calls, "offline": True})
    assert (totals["mode"], totals["cached"]) == ("offline", 0)
