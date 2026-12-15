"""LLM 단계: 실제 보관본의 바뀐 구간과 손으로 쓴 모델 답으로 검사·분류를 확인한다(네트워크 없음).

모델 답은 실제 모델이 낼 법한 답을 흉내 낸 것이다. 인용은 보관본 원문 그대로이고,
하나는 일부러 원문에 없는 인용(환각)이다.
"""

import json
import re
from pathlib import Path

import httpx
import pytest
from test_contracts import errors

from checker import triage as triage_module
from checker.capabilities import Capabilities
from checker.compare import compare
from checker.config import load_sources
from checker.pipeline import Outcome, analyze
from checker.report import build_report
from checker.rowdiff import diff_rows
from checker.rules import RuleSet, load_rules
from checker.triage import (
    Item,
    _select_prompt_rules,
    apply_answer,
    ask_in_halves,
    build_items,
    build_messages,
    normalise_finding,
    prompt_too_long,
    triage,
    unit_numbers,
    verify,
)
from checker.triage_models import load_logic_types
from checker.triage_verify import contradicts_itself, same_numbers
from llm.client import (
    BACKUP,
    DEFAULT_MODELS,
    PRIMARY,
    Budget,
    BudgetExhausted,
    CostLimitReached,
    LlmAnswer,
    LlmClient,
    LlmCutOff,
    LlmError,
)

EN = "ncd-application"
JP = "ncd-application-ja"
LIST_ID = "ncd-controlled-list"
NOW = "2026-12-02T00:00:00Z"


def item(
    change,
    kind,
    quote,
    condition="NONE",
    ingredient="",
    applies_to="",
    old="",
    new="",
    unit="",
    units=None,
):
    """모델 답 하나. unit만 주면 단위가 하나뿐이던 예전 답, units면 (이전 값, 새 값)의 단위다."""
    own = {"unit": unit} if units is None else {"old_unit": units[0], "new_unit": units[1]}
    return {
        "change": change,
        "kind": kind,
        "condition_type": condition,
        "ingredient": ingredient,
        "applies_to": applies_to,
        "old_value": old,
        "new_value": new,
        **own,
        "effective_from": "",
        "quote": quote,
        "summary_ko": "요약",
    }


EN_2024 = [
    item(1, "NOT_A_RULE", "From January 6th, we will start processing applications for January 16th Japan arrivals or after."),
    item(2, "WORDING_ONLY", "General medicines (unregulated):Tramadol..."),
    item(3, "NOT_A_RULE", "When you submitted an application form with your electronic signature, please make sure to indicate to that effect in your email."),
    item(4, "NEW_RULE", 'it will not be accertable just "personal use", "medical conditions", "travel"', "DOCUMENT_REQUIRED", applies_to="medical certificate"),
    item(5, "NEW_RULE", "The date of issue of medical certificate (Issued date within 3 months)", "DOCUMENT_REQUIRED", applies_to="medical certificate", new="3", unit="months"),
    item(5, "VALUE_CHANGED", "The medical certificate must be issued within 6 months.", "DOCUMENT_REQUIRED", new="6", unit="months"),
    item(6, "NOT_A_RULE", 'Our email system cannot view "HEIC files".'),
    item(7, "NOT_A_RULE", "You should apply at least 14 days prior to your travel. In case of urgency, please contact us."),
    item(8, "NOT_A_RULE", "Please note that contacting us does not necessarily mean that your application will be handled."),
    item(9, "NOT_A_RULE", "If you are sending a file larger than 10MB, please send it in multiple emails."),
    item(10, "WORDING_ONLY", "The signature of the doctor who prescribed your medicines"),
    item(11, "WORDING_ONLY", "Methamphetamine and Amphetamine(INN:Dexamphetamine, Levamfetamine)"),
    item(12, "RULE_REMOVED", "Cannabis", "PROHIBITED", ingredient="cannabis", applies_to="cannabis"),
    item(13, "RULE_REMOVED", "Using medicines manufactured from Cannabis or importing Cannabis for purposes other than research is prohibited under the Cannabis Control Act.", "PROHIBITED", applies_to="medicines made from cannabis"),
]  # fmt: skip

JP_2020 = [
    item(1, "NOT_A_RULE", "申請書(記載例含む)/Application form(sample attached)"),
    item(2, "NEW_RULE", "なお、必ず申請者本人が許可を受けた麻薬・覚醒剤原料を携帯して下さい。", "PERMIT_REQUIRED", applies_to="stimulant raw materials"),
    item(3, "WORDING_ONLY", "向精神薬を自己の疾病の治療のために携帯して出入国する際は、下図により手続きの有無等を確認してください。"),
    item(4, "RULE_REMOVED", "その他の薬物(大麻、覚醒剤原料等)について", "PROHIBITED", applies_to="stimulant raw materials"),
    item(5, "RULE_REMOVED", "覚醒剤原料は、「覚せい剤取締法」の規定により、医療用の医薬品であっても、携帯による輸入(輸出)はできません。", "PROHIBITED", applies_to="stimulant raw materials"),
]  # fmt: skip


def fake_model(tmp_path, answers, limit=10):
    """사용자 메시지 첫 줄의 출처 id로 답을 고르는 가짜 OpenRouter."""
    pages = []

    def handler(request):
        body = json.loads(request.content)
        page = body["messages"][1]["content"].split()[1]
        pages.append(page)
        content = json.dumps({"items": answers[page]}, ensure_ascii=False)
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "provider": "Nvidia",
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 300},
            },
        )

    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", limit, today="2026-12-02"),
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
    )
    return client, pages


def verbose_model(tmp_path, answers, most=4, limit=20, models=DEFAULT_MODELS):
    """바뀐 구간이 most곳보다 많으면 추론이 max_tokens를 넘어 답이 잘리는 가짜 OpenRouter."""
    asked = []

    def handler(request):
        body = json.loads(request.content)
        user = body["messages"][1]["content"]
        changes = [int(n) for n in re.findall(r"^Change (\d+)", user, re.M)]
        asked.append((body["model"], changes))
        cut = len(changes) > most
        content = "" if cut else json.dumps({"items": answers[user.split()[1]]})
        return httpx.Response(
            200,
            json={
                "model": body["model"],
                "provider": "Nvidia",
                "choices": [
                    {"message": {"content": content}, "finish_reason": "length" if cut else "stop"}
                ],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 24000 if cut else 300},
            },
        )

    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", limit, today="2026-12-02"),
        models=models,
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
    )
    return client, asked


def page_change(sources, page, source_id, old, new):
    src = sources[source_id]
    return analyze(src, page(new), analyze(src, page(old), None).lines)


def reasons(result):
    return sorted(entry["reason"] for entry in result.needs_review)


def test_2024_update_is_sorted_into_rules_and_noise(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    client, pages = fake_model(tmp_path, {EN: EN_2024})
    result = triage([outcome], None, None, sources, client, NOW)
    assert pages == [EN, EN]  # 바뀐 구간 13곳은 8곳·5곳으로 나눠 부른다
    assert result.changes == []  # 성분 하나에 대한 규칙이 아니라 바로 적용할 변경은 없다
    # 접수 일정, 메일 안내, 문구 수정 등. 2번(분류별 성분 예시 추가)은 모델이 '문구만'이라 해도
    # 마약·에페드린 이름이 새로 나와서 사람에게 간다(#213).
    assert len(result.dismissed) == 8
    assert reasons(result) == [
        "LLM_CHECK_FAILED",  # 원문에 없는 '6 months' 인용
        "LLM_NEW_CONDITION",  # 진단서 사유 기재 조건(서류 조건: 엔진에 없는 유형)
        "LLM_NEW_CONDITION",  # 진단서 발행 3개월 이내(사례 E)
        "LLM_RULE_REMOVED",  # 금지 목록에서 대마 삭제(사례 D)
        "LLM_RULE_REMOVED",  # 대마 유래 의약품 반입 불가 FAQ 삭제
        "RULE_TERMS_CHANGED",  # 2번: 분류별 성분 예시(마약·에페드린) 추가
    ]
    three_months = [e for e in result.needs_review if e["llm"]["new_value"] == "3"][0]
    assert three_months["checks"] == {
        "quote_found": True,
        "quote_in_change": True,
        "number_in_quote": True,
        "condition_type_given": True,
    }
    assert result.usage["requests"] == 2
    assert result.usage["requests_left_today"] == {"openrouter": 8}
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []


def test_recorded_answer_of_the_real_model(sources, page):
    # 2026-12-02 Nemotron 3.5 Super(무료)의 실제 답. 13곳을 한 번에 보냈다(나눠 부르기 전).
    fixture = (
        Path(__file__).parent / "fixtures" / "llm" / "ncd_en_2024-12_nemotron-3.5-super-vl.json"
    )
    recorded = json.loads(fixture.read_text(encoding="utf-8"))
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    answer = LlmAnswer(recorded["data"], recorded["model"], recorded["served_by"])
    result = apply_answer(sources[EN], sources[EN].url, build_items(outcome, None), answer)
    routed = {e["llm"]["quote"][:40]: e["reason"] for e in result.needs_review}
    assert sorted(routed.values()) == [
        "LLM_NEW_CONDITION",
        "LLM_RULE_REMOVED",
        "LLM_RULE_REMOVED",
        "RULE_TERMS_CHANGED",  # 2번: 분류별 성분 예시 추가(#213)
    ]
    assert (
        routed["The date of issue of medical certificate"] == "LLM_NEW_CONDITION"
    )  # 사례 E(서류 조건)
    # 9곳은 넘긴다. 그중 4번('personal use'만으로는 안 됨)은 모델이 '문구만'이라 해서 놓친 것으로,
    # 정확도 평가에서 오답으로 센다. 7번('【NOTE】')은 줄 전체 인용이라 근거로 인정한다.
    assert len(result.dismissed) == 9


def test_short_quote_counts_only_as_a_whole_line():
    note = Item(1, "text", [], ["【NOTE】"], ["Location and E-mail address list"])
    finding = normalise_finding(item(1, "WORDING_ONLY", "【NOTE】"))
    assert verify(finding, note)["quote_found"] is True
    line = Item(1, "text", [], ["Yes. You can bring it with a permit."])
    finding = normalise_finding(item(1, "NEW_RULE", "Yes.", "PERMIT_REQUIRED"))
    assert verify(finding, line)["quote_found"] is False


def test_a_sentence_split_over_two_lines_can_be_quoted_whole():
    """가상 변경 평가에서 CBD 금지 문장의 인용이 다음 줄("Japan.")까지 이어져 검사에 떨어졌다."""
    line = Item(
        number=1,
        origin="text",
        removed=["you cannot bring prohibited drugs and controlled drugs into"],
        added=["you cannot bring prohibited drugs and products containing CBD into"],
        context_before=["in the purpose of self-medication during your stay."],
        context_after=["Japan."],
    )
    quote = "you cannot bring prohibited drugs and products containing CBD into Japan."
    checks = verify(normalise_finding(item(1, "NEW_RULE", quote, "prohibited")), line)
    assert (checks["quote_found"], checks["quote_in_change"]) == (True, True)
    beside = "in the purpose of self-medication during your stay."
    checks = verify(normalise_finding(item(1, "NEW_RULE", beside, "prohibited")), line)
    assert (checks["quote_found"], checks["quote_in_change"]) == (True, False)


def test_an_answer_about_unchanged_text_is_set_aside_or_sent_to_people(tmp_path, sources):
    """바뀐 줄 옆의 그대로인 문장을 새 규칙으로 본 답은 넘기되, 그 답뿐이면 사람에게 간다."""
    added = "◆ Other Drugs, Quasi drugs : Up to 3 month supply"
    beside = "In addition, no product containing the designated ingredients shall be imported."
    hunk = {
        "op": "replace",
        "removed": [added.replace("3 month", "2 month")],
        "added": [added],
        "context_before": [],
        "context_after": [beside],
    }
    outcome = Outcome(JP, sources[JP].url, "changed", lines=[], hunks=[hunk])
    real = item(1, "NEW_RULE", added, "days_supply_limit", new="3", unit="months")
    wrong = item(1, "NEW_RULE", beside, "approval_required", applies_to="designated ingredients")
    client, _ = fake_model(tmp_path, {JP: [real, wrong]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert [r["llm"]["quote"] for r in result.needs_review] == [added]
    assert [(d["llm"]["quote"], d["note"]) for d in result.dismissed] == [
        (beside, "바뀌지 않은 옆 글을 인용한 답이라 넘긴다")
    ]
    client, _ = fake_model(tmp_path / "alone", {JP: [wrong]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert reasons(result) == ["LLM_CHECK_FAILED"] and result.dismissed == []
    assert "quote_in_change" in result.needs_review[0]["note"]


def test_each_value_keeps_its_own_unit():
    def units(**fields) -> tuple[str, str, str]:
        finding = normalise_finding({**item(1, "VALUE_CHANGED", "인용문"), **fields})
        return finding["old_unit"], finding["new_unit"], finding["unit"]

    own = {"old_unit": "months", "new_unit": "weeks"}
    assert units(old_value="1", new_value="2", **own) == ("months", "weeks", "weeks")
    assert units(old_value="1", new_value="", **own) == ("months", "weeks", "months")  # 삭제
    assert units(new_value="2", old_unit="", new_unit="days") == ("days", "days", "days")
    assert units(old_value="1", new_value="2", unit="months") == ("months", "months", "months")


def test_numbers_compare_periods_in_days():
    assert same_numbers(unit_numbers(["Up to 2 month supply"]), unit_numbers(["60 days supply"]))
    assert same_numbers(unit_numbers(["2週間分"]), unit_numbers(["14日分"]))
    assert not same_numbers(unit_numbers(["Up to 2 month"]), unit_numbers(["Up to 61 days"]))
    assert not same_numbers(unit_numbers(["30 mg"]), unit_numbers(["30 days"]))


def test_file_size_values_do_not_contradict_a_not_a_rule_answer():
    """메일 첨부 한도 10MB→20MB를 '규칙 아님'이라 하면서 값을 적은 답은 어긋난 답이 아니다."""
    sizes = normalise_finding(item(1, "NOT_A_RULE", "q", old="10", new="20", unit="MB"))
    assert contradicts_itself(sizes) is False
    days = normalise_finding(item(1, "NOT_A_RULE", "q", old="30", new="60", unit="days"))
    assert contradicts_itself(days) is True
    bare = normalise_finding(item(1, "NOT_A_RULE", "q", old="10", new="20"))
    assert contradicts_itself(bare) is True  # 단위가 없으면 전처럼 사람에게 보낸다
    dated = normalise_finding(item(1, "NOT_A_RULE", "q", old="10", new="20", unit="MB"))
    dated["effective_from"] = "2027-01-01"
    assert contradicts_itself(dated) is True


def test_the_same_period_in_two_units_does_not_contradict_a_wording_only_answer():
    def contradicts(old: str, new: str, units: tuple[str, str]) -> bool:
        answer = item(1, "WORDING_ONLY", "인용문", old=old, new=new, units=units)
        return contradicts_itself(normalise_finding(answer))

    assert not contradicts("2", "60", ("months", "days"))
    assert contradicts("2", "61", ("months", "days"))
    assert contradicts("2", "3", ("months", "months"))


def test_a_period_converted_to_days_matches_the_quoted_period():
    """모델이 인용문의 "2 weeks"를 규칙 단위(days)로 옮겨 14로 답해도 숫자 검사를 통과한다.

    가상 변경 평가(향정신성 의약품 1개월→2주)에서 모델은 맞게 30→14 days로 답했지만 인용문에
    14가 없어 세 번 모두 사람에게 갔다.
    """
    quote = "*1. If you import the psychotropics more than 2 weeks supply, please contact us."
    line = Item(1, "text", [quote.replace("2 weeks", "1 month")], [quote])

    def number_in_quote(new: str, unit: str, text: str = quote, at: Item = line) -> bool:
        finding = normalise_finding(
            item(1, "VALUE_CHANGED", text, "days_supply_limit", old="30", new=new, unit=unit)
        )
        return verify(finding, at)["number_in_quote"]

    assert number_in_quote("14", "days") is True
    assert number_in_quote("2", "weeks") is True  # 인용문의 숫자 그대로
    assert number_in_quote("15", "days") is False  # 인용문의 기간(14일)과 다른 값
    assert number_in_quote("14", "mg") is False  # 기간 단위가 아니면 옮기지 않는다
    japanese = "向精神薬は1か月分を超える場合、事前に確認が必要です。"
    at = Item(1, "text", [], [japanese])
    assert number_in_quote("30", "days", japanese, at) is True


def test_failed_call_sends_only_its_part_back_to_people(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    calls = []

    def handler(request):
        calls.append(request)
        if len(calls) > 1:  # 두 번째 묶음: 키 오류(예비 모델도 부르지 않는다)
            return httpx.Response(401, json={"error": {"code": 401, "message": "bad key"}})
        content = json.dumps({"items": EN_2024}, ensure_ascii=False)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", 10, today="2026-12-02"),
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
    )
    result = triage([outcome], None, None, sources, client, NOW)
    back = [e for e in result.needs_review if e["type"] == "TEXT_CHANGED"]
    assert len(calls) == 2 and len(back) == 5  # 9~13번
    assert all("401" in e["llm_status"] for e in back)
    assert len(result.dismissed) == 5  # 1~8번 중 넘긴 것(2번은 RULE_TERMS_CHANGED)


def test_reworded_sentence_with_same_period_is_dismissed(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    answer = item(
        1, "WORDING_ONLY", "If there are not 14days until your arrival date, please contact us."
    )
    client, _ = fake_model(tmp_path, {EN: [answer]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert len(result.dismissed) == 1 and result.needs_review == []


def test_changed_period_is_never_dismissed(tmp_path, sources):
    hunk = {
        "op": "replace",
        "removed": ["The certificate must be issued within 3 months."],
        "added": ["The certificate must be issued within 6 months."],
        "context_before": [],
        "context_after": [],
    }
    outcome = Outcome(EN, sources[EN].url, "changed", lines=[], hunks=[hunk])
    answer = item(1, "WORDING_ONLY", "The certificate must be issued within 6 months.")
    client, _ = fake_model(tmp_path, {EN: [answer]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert result.dismissed == [] and reasons(result) == ["NUMBERS_CHANGED"]


def dismissed_by_model(tmp_path, sources, removed, added, ruleset=None, source_id=JP):
    """모델이 '문구만 바뀜'이라고 답한 구간 하나를 점검기에 넣는다(#213)."""
    hunk = {
        "op": "replace",
        "removed": removed,
        "added": added,
        "context_before": [],
        "context_after": [],
    }
    outcome = Outcome(source_id, sources[source_id].url, "changed", lines=[], hunks=[hunk])
    answer = item(1, "WORDING_ONLY", (added or removed)[0])
    client, _ = fake_model(tmp_path, {source_id: [answer]})
    return triage([outcome], None, ruleset, sources, client, NOW)


def test_permit_extended_to_stimulant_raw_materials_is_never_dismissed(tmp_path, sources):
    # 평가 사례 A-2(2019-12-23 → 2020-03-30): 허가 대상에 각성제 원료가 들어갔는데
    # 2026-12-06 재실행에서 모델이 WORDING_ONLY라고 답했다.
    result = dismissed_by_model(
        tmp_path,
        sources,
        [
            "必ず、申請者本人が麻薬を携帯しなければなりません。知人等に麻薬を託すことはできません。",
        ],
        [
            "なお、必ず申請者本人が許可を受けた麻薬・覚醒剤原料を携帯して下さい。この許可を受けても、知人等に麻薬・覚醒剤原料を託したり、別途郵送したりすることはできません。",
        ],
    )
    assert result.dismissed == [] and reasons(result) == ["RULE_TERMS_CHANGED"]


def test_removed_stimulant_import_ban_is_never_dismissed(tmp_path, sources):
    # 평가 사례 B-6(2020-04-09 → 2020-11-18): 각성제 원료(에페드린 등) 수입 금지 문장이
    # 이름 변경(覚せい剤 → 覚醒剤)과 함께 빠졌는데 모델이 WORDING_ONLY라고 답했다.
    result = dismissed_by_model(
        tmp_path,
        sources,
        [
            "覚せい剤及び覚せい剤原料",
            "「覚せい剤取締法」の規定により、覚せい剤(メタンフェタミン、アンフェタミン)のほか、覚せい剤原料(一定濃度を超えるエフェドリン等)も、輸入が禁止されており、違反した場合には処罰されます。",
        ],
        [
            "覚醒剤",
            "「覚醒剤取締法」の規定により、覚せい剤(メタンフェタミン、アンフェタミン)の輸入は禁止されており、違反した場合には処罰されます。",
        ],
    )
    assert result.dismissed == [] and reasons(result) == ["RULE_TERMS_CHANGED"]


@pytest.mark.parametrize(
    "removed, added",
    [
        ("麻薬を携帯して輸入することはできません。", "麻薬を携帯して輸入することができます。"),
        ("Cannabis products are prohibited.", "Cannabis products need a permit."),
        ("대마 제품은 반입이 금지된다.", "대마 제품은 사전 허가를 받으면 반입할 수 있다."),
        # 금지가 부정으로 풀린 경우(같은 '금지' 낱말이 양쪽에 있다)
        ("Cannabis products are prohibited.", "Cannabis products are not prohibited."),
        ("大麻製品の輸入は禁止されています。", "大麻製品の輸入は禁止されていません。"),
        ("대마 제품은 반입이 금지된다.", "대마 제품은 반입이 금지되지 않는다."),
    ],
)
def test_ban_turned_into_permission_is_never_dismissed(tmp_path, sources, removed, added):
    result = dismissed_by_model(tmp_path, sources, [removed], [added])
    assert result.dismissed == [] and reasons(result) == ["RULE_TERMS_CHANGED"]


@pytest.mark.parametrize(
    "removed, added",
    [
        # 평가 사례 B-8: 서류 이름만 바뀜
        ("医薬品等輸入報告書(薬監証明)発給状況", "医薬品等輸入報告書(輸入確認証)発給状況"),
        # 같은 법률 용어의 옛 표기(覚せい剤 → 覚醒剤)
        ("覚せい剤の輸入は禁止されています。", "覚醒剤の輸入は禁止されています。"),
        # 신청 안내의 'cannot'·'permit'은 규정 효력의 말로 보지 않는다(평가 사례 DE-6, I3-1)
        ("", 'Our email system cannot view "HEIC files".'),
        ("We are unable to process application documents or issue permits.", ""),
        # '불가피'는 불가(금지)가 아니다
        ("메일 장애로 처리 지연이 불가피합니다.", "메일 장애로 처리가 늦어질 수 있습니다."),
    ],
)
def test_wording_change_without_rule_terms_is_still_dismissed(tmp_path, sources, removed, added):
    result = dismissed_by_model(
        tmp_path, sources, [removed] if removed else [], [added] if added else [], source_id=EN
    )
    assert len(result.dismissed) == 1 and result.needs_review == []


def test_removed_rule_ingredient_is_never_dismissed(tmp_path, sources):
    # 규칙 데이터에 있는 성분명(별칭 포함)도 규제 대상 이름으로 본다.
    rule = {
        "rule_id": "JP-IMPORT-tapentadol-permit",
        "country": "JP",
        "direction": "IMPORT",
        "ingredient_inn": "tapentadol",
        "condition_type": "PERMIT_REQUIRED",
        "verdict_if_triggered": "APPROVAL_REQUIRED",
        "source_id": EN,
    }
    ruleset = RuleSet(rules=[rule], aliases={"tapentadol": ["Palexia"]})
    # 제로폭 공백이 끼어도 별칭으로 알아본다
    removed = ["Pale​xia and tramadol tablets: see the list of controlled substances."]
    added = ["Tramadol tablets: see the list of controlled substances."]
    assert len(dismissed_by_model(tmp_path, sources, removed, added, source_id=EN).dismissed) == 1
    result = dismissed_by_model(tmp_path / "rules", sources, removed, added, ruleset, EN)
    assert result.dismissed == [] and reasons(result) == ["RULE_TERMS_CHANGED"]


def test_2020_stimulant_permit_change(tmp_path, sources, page):
    # 사례 A: 각성제 원료가 '휴대 반입 불가'에서 '사전 허가'로 바뀜(일본어 페이지)
    outcome = page_change(
        sources, page, JP, "ncd_jp_shinsei5_2019-12-23", "ncd_jp_shinsei5_2020-03-30"
    )
    client, _ = fake_model(tmp_path, {JP: JP_2020})
    result = triage([outcome], None, None, sources, client, NOW)
    assert reasons(result) == [
        "LLM_RULE_CHANGE",  # 허가받은 각성제 원료를 본인이 휴대
        "LLM_RULE_REMOVED",
        "LLM_RULE_REMOVED",
        "NUMBERS_CHANGED",  # 1번 구간의 우편 무게(50g, 25g)가 사라짐: 사람이 확인
    ]
    assert len(result.dismissed) == 1


def test_value_change_and_new_ingredient_become_changes(tmp_path, sources):
    rule = {
        "rule_id": "JP-IMPORT-pseudoephedrine-conc",
        "country": "JP",
        "direction": "IMPORT",
        "ingredient_inn": "pseudoephedrine",
        "condition_type": "concentration_limit",
        "value": 10,
        "unit": "%",
        "verdict_if_triggered": "APPROVAL_REQUIRED",
        "source_id": EN,
    }
    old = "Medicines containing 10% or less of pseudoephedrine can be carried without a permit."
    new = old.replace("10%", "5%")
    tapentadol = "Tapentadol is a narcotic: you need a permit before you enter Japan."
    hunks = [
        {
            "op": "replace",
            "removed": [old],
            "added": [new],
            "context_before": [],
            "context_after": [],
        },
        {
            "op": "insert",
            "removed": [],
            "added": [tapentadol],
            "context_before": [],
            "context_after": [],
        },
    ]
    outcome = Outcome(EN, sources[EN].url, "changed", lines=[], hunks=hunks)
    answers = [
        item(
            1,
            "VALUE_CHANGED",
            new,
            "concentration_limit",
            "Pseudoephedrine",
            old="10",
            new="5",
            unit="%",
        ),
        item(2, "NEW_RULE", tapentadol, "approval_required", "tapentadol"),
    ]
    client, _ = fake_model(tmp_path, {EN: answers})
    result = triage([outcome], None, RuleSet(rules=[rule]), sources, client, NOW)
    update, add = result.changes
    assert (update["op"], update["field"], update["old"], update["new"]) == (
        "UPDATE",
        "value",
        10,
        5,
    )
    assert update["effect"] == "stricter"
    assert update["extracted_by"].startswith("nvidia/nemotron-3.5-super-vl:free")
    assert add["op"] == "ADD" and add["rule"]["rule_id"] == "JP-IMPORT-tapentadol-permit"
    assert add["rule"]["verdict_if_triggered"] == "APPROVAL_REQUIRED"
    assert result.needs_review == []
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []


def test_condition_not_in_the_engine_goes_to_people_with_the_reason(tmp_path, sources):
    # 서류 조건은 판정 엔진의 어느 ruleType으로도 나타낼 수 없다(#268)
    added = "The medical certificate must be issued within 3 months before your arrival."
    hunk = {
        "op": "insert",
        "removed": [],
        "added": [added],
        "context_before": [],
        "context_after": [],
    }
    outcome = Outcome(EN, sources[EN].url, "changed", lines=[], hunks=[hunk])
    answer = item(1, "NEW_RULE", added, "NOT_IN_ENGINE", applies_to="medical certificate")
    client, _ = fake_model(tmp_path, {EN: [answer]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert result.changes == [] and result.dismissed == []
    (review,) = result.needs_review
    assert (review["type"], review["reason"]) == ("NEW_CONDITION_TYPE", "LLM_NEW_CONDITION")
    assert "엔진에 없는 유형" in review["note"]
    assert review["llm"]["condition_type"] == "NOT_IN_ENGINE"
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []


def test_table_notes_are_sent_with_their_rules(tmp_path, sources, edition, sample_rules):
    # 2021-10 → 2023-08 판: 주석이 바뀐 규칙 5개(메타돈의 새 조건, 함량 문구 4개)
    old, new = edition("2021-10"), edition("2023-08")
    outcome = Outcome(
        LIST_ID,
        sources[LIST_ID].url,
        "changed",
        lines=new.frame,
        rows=new.rows,
        row_changes=diff_rows(old.rows, new.rows),
    )
    comparison = compare([outcome], sources, sample_rules, NOW)
    items = build_items(outcome, comparison)
    assert [i.rule_id for i in items][-1] == "JP-IMPORT-methadone-permit"
    answers = [
        item(i.number, "WORDING_ONLY", i.added[0])
        if i.rule_id != "JP-IMPORT-methadone-permit"
        else item(i.number, "NEW_RULE", i.added[0], "OTHER", "methadone", "substance use disorder")
        for i in items
    ]
    client, _ = fake_model(tmp_path, {LIST_ID: answers})
    result = triage([outcome], comparison, sample_rules, sources, client, NOW)
    assert [e["type"] for e in result.needs_review] == ["NEW_CONDITION_TYPE"]
    assert len(result.dismissed) == 4  # 10%·1% 숫자는 그대로인 문구 수정
    report = build_report(NOW, [outcome], comparison, sample_rules.release, result)
    assert errors("check-result", report) == []  # 유지보수 실행의 입력 계약에 맞는다
    assert [e["reason"] for e in report["needs_review"]].count("NOTE_CHANGED") == 0
    assert report["llm_calls"] == 1 and len(report["llm_dismissed"]) == 4


def test_without_key_the_text_changes_stay_for_people(sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    result = triage([outcome], None, None, sources, None, NOW, "키 없음")
    report = build_report(NOW, [outcome], llm=result)
    (text,) = report["needs_review"]
    assert text["type"] == "TEXT_CHANGED" and text["llm_status"] == "키 없음"
    assert errors("check-result", report) == []
    assert report["llm_calls"] == 0 and report["llm_usage"] is None


def test_unanswered_changes_go_back_to_people(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    client, _ = fake_model(tmp_path, {EN: EN_2024[:1]})
    result = triage([outcome], None, None, sources, client, NOW)
    left = [e for e in result.needs_review if e["type"] == "TEXT_CHANGED"]
    assert len(left) == 12 and all(e["llm_status"] for e in left)
    report = build_report(NOW, [outcome], llm=result)
    assert sum(e["type"] == "TEXT_CHANGED" for e in report["needs_review"]) == 12


def test_daily_limit_skips_the_remaining_pages(tmp_path, sources, page):
    en = page_change(sources, page, EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    jp = page_change(sources, page, JP, "ncd_jp_shinsei5_2019-12-23", "ncd_jp_shinsei5_2020-03-30")
    answer = item(
        1, "WORDING_ONLY", "If there are not 14days until your arrival date, please contact us."
    )
    client, pages = fake_model(tmp_path, {EN: [answer]}, limit=1)
    result = triage([en, jp], None, None, sources, client, NOW)
    assert pages == [EN]
    assert "한도" in result.skipped[JP]


def test_cost_limit_skips_the_remaining_pages_and_goes_to_people(
    tmp_path, sources, page, monkeypatch
):
    en = page_change(sources, page, EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    jp = page_change(sources, page, JP, "ncd_jp_shinsei5_2019-12-23", "ncd_jp_shinsei5_2020-03-30")
    client, pages = fake_model(tmp_path, {EN: [], JP: []})

    def over_limit(messages, name, schema, max_tokens=24_000):
        pages.append("called")
        raise CostLimitReached("실행당 비용 한도($1)에 닿아 남은 모델 호출을 하지 않는다")

    monkeypatch.setattr(client, "complete_json", over_limit)
    result = triage([en, jp], None, None, sources, client, NOW)
    assert pages == ["called"]  # 첫 묶음에서 막히면 남은 출처는 부르지 않는다
    assert "비용 한도" in result.skipped[EN] and "비용 한도" in result.skipped[JP]
    assert all(e["type"] == "TEXT_CHANGED" for e in result.needs_review)


def test_change_too_long_even_after_splitting_is_not_sent(tmp_path, sources, page, monkeypatch):
    monkeypatch.setattr(triage_module, "MAX_PROMPT_CHARS", 500)
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    client, pages = fake_model(tmp_path, {})
    result = triage([outcome], None, None, sources, client, NOW)
    assert pages == [] and "너무 길어" in result.skipped[EN]


def test_long_prompt_is_split_before_it_is_sent(tmp_path, sources, page, monkeypatch):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    first_eight = build_messages(sources[EN], sources[EN].url, build_items(outcome, None)[:8], [])
    monkeypatch.setattr(
        triage_module, "MAX_PROMPT_CHARS", sum(len(m["content"]) for m in first_eight) - 1
    )
    client, asked = verbose_model(tmp_path, {EN: EN_2024}, most=99)
    result = triage([outcome], None, None, sources, client, NOW)
    assert asked[:2] == [(PRIMARY.id, [1, 2, 3, 4]), (PRIMARY.id, [5, 6, 7, 8])]  # 8곳은 안 보냄
    assert len(result.dismissed) == 8  # 2번은 RULE_TERMS_CHANGED
    assert not [e for e in result.needs_review if e["type"] == "TEXT_CHANGED"]


def test_one_changed_line_fits_in_one_call_for_every_source():
    """정책 원본의 규칙·capability 목록·표준 로직 유형을 다 넣어도 한 줄 변경은 한 번에 보낸다.

    표준 로직 유형(#532)이 프롬프트에 더해지면서 마약단속부 신청 안내(ncd-application)의 한 줄
    변경 프롬프트가 옛 한도(24,000자)를 넘어, 그 페이지의 변경은 모델 없이 모두 사람에게 갔다.
    """
    policies = Path(__file__).resolve().parents[2] / "data" / "policies"
    ruleset = load_rules(policies)
    capabilities = Capabilities.load()
    logic_types = load_logic_types(policies)
    line = "◆ Listed medicines : Up to 1 month supply"
    item = Item(1, "text", [line], [line.replace("1 month", "2 month")], ["앞 줄"], ["뒤 줄"])
    too_long = []
    for source in load_sources():
        rules, _ = _select_prompt_rules(ruleset, source, [item])
        if prompt_too_long(
            source, source.url, rules, [item], capabilities=capabilities, logic_types=logic_types
        ):
            too_long.append(source.id)
    assert too_long == []


def test_cut_off_batch_is_split_in_half_and_asked_again(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    client, asked = verbose_model(tmp_path, {EN: EN_2024})
    result = triage([outcome], None, None, sources, client, NOW)
    assert asked == [
        (PRIMARY.id, [1, 2, 3, 4, 5, 6, 7, 8]),  # 잘림
        (BACKUP.id, [1, 2, 3, 4, 5, 6, 7, 8]),  # 예비 모델도 잘림: 반으로 나눈다
        (PRIMARY.id, [1, 2, 3, 4]),
        (PRIMARY.id, [5, 6, 7, 8]),
        (PRIMARY.id, [9, 10, 11, 12, 13]),
        (BACKUP.id, [9, 10, 11, 12, 13]),
        (PRIMARY.id, [9, 10, 11]),
        (PRIMARY.id, [12, 13]),
    ]
    # 한 번에 답을 받았을 때와 같은 결과(test_2024_update_is_sorted_into_rules_and_noise)
    assert len(result.dismissed) == 8  # 2번은 RULE_TERMS_CHANGED
    assert reasons(result) == [
        "LLM_CHECK_FAILED",
        "LLM_NEW_CONDITION",
        "LLM_NEW_CONDITION",
        "LLM_RULE_REMOVED",
        "LLM_RULE_REMOVED",
        "RULE_TERMS_CHANGED",
    ]
    assert result.usage["requests"] == 8 and len(result.usage["failures"]) == 4


def test_part_still_cut_off_after_two_splits_goes_to_people(tmp_path, sources, page):
    outcome = page_change(
        sources, page, JP, "ncd_jp_shinsei5_2019-12-23", "ncd_jp_shinsei5_2020-03-30"
    )
    client, asked = verbose_model(tmp_path, {JP: JP_2020}, most=0, models=(PRIMARY,))
    result = triage([outcome], None, None, sources, client, NOW)
    # 5곳 → 3곳·2곳 → 2곳·1곳·1곳·1곳에서 멈춘다(MAX_SPLITS = 2): 요청 1+2+4 = 7회
    split = [[1, 2, 3, 4, 5], [1, 2, 3], [1, 2], [3], [4, 5], [4], [5]]
    assert [changes for _, changes in asked] == split
    back = [e for e in result.needs_review if e["type"] == "TEXT_CHANGED"]
    assert [e["part"] for e in back] == [1, 2, 3, 4, 5]
    assert all("잘렸다" in e["llm_status"] for e in back)


def test_daily_limit_in_the_middle_of_a_split(tmp_path, sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2024-07-12", "ncd_en_2024-12-14")
    client, asked = verbose_model(tmp_path, {EN: EN_2024}, limit=3)
    result = triage([outcome], None, None, sources, client, NOW)
    assert [changes for _, changes in asked] == [[1, 2, 3, 4, 5, 6, 7, 8]] * 2 + [[1, 2, 3, 4]]
    back = [e["part"] for e in result.needs_review if e["type"] == "TEXT_CHANGED"]
    assert back == [5, 6, 7, 8, 9, 10, 11, 12, 13]  # 한도를 다 써서 부르지 못한 구간
    assert "한도" in result.skipped[EN]


def test_ask_in_halves_splits_only_batches_that_are_too_big():
    parts = [Item(n, "text", [], [f"line {n}"]) for n in range(1, 9)]
    labels = []

    def ask(batch, label):
        labels.append(label)
        if len(batch) > 2:
            raise LlmCutOff("답이 잘렸다")
        return LlmAnswer({"items": []}, "model", "model")

    pieces = ask_in_halves(parts, ask)
    assert labels == ["", "a", "aa", "ab", "b", "ba", "bb"]
    assert [p.label for p in pieces] == ["aa", "ab", "ba", "bb"]
    assert [i.number for p in pieces for i in p.items] == list(range(1, 9))
    # 한 번만 나누게 하면 4곳짜리 둘이 잘린 채로 돌아온다
    pieces = ask_in_halves(parts, ask, max_splits=1)
    assert [(p.label, type(p.error)) for p in pieces] == [("a", LlmCutOff), ("b", LlmCutOff)]

    def broken(batch, label):
        raise LlmError("HTTP 500")  # 나눠도 나아지지 않는 실패

    (piece,) = ask_in_halves(parts, broken)
    assert piece.label == "" and len(piece.items) == 8 and piece.answer is None


def test_a_cut_off_batch_that_cannot_be_split_is_asked_once_more_in_short():
    parts = [Item(n, "text", [], [f"line {n}"]) for n in range(1, 4)]
    shorter = []

    def cut(batch, label):
        raise LlmCutOff("답이 잘렸다")

    def short(batch, label):
        shorter.append((label, len(batch)))
        if label == "b":
            raise LlmCutOff("짧은 질문의 답도 잘렸다")
        return LlmAnswer({"items": []}, "model", "model")

    # 나눌 수 있는 동안은 나누고, 더 나눌 수 없는 묶음만 한 번 더 묻는다
    pieces = ask_in_halves(parts, cut, max_splits=1, ask_short=short)
    assert shorter == [("a", 2), ("b", 1)]
    assert [p.answer is not None for p in pieces] == [True, False]
    assert "짧은 질문" in str(pieces[1].error)

    def broken(batch, label):
        raise LlmError("HTTP 500")

    shorter.clear()
    (piece,) = ask_in_halves(parts[:1], broken, ask_short=short)  # 잘린 것이 아닌 실패
    assert shorter == [] and piece.answer is None

    def spent(batch, label):
        raise BudgetExhausted("하루 한도를 다 썼다")

    pieces = ask_in_halves(parts, cut, max_splits=1, ask_short=spent)
    assert [type(p.error) for p in pieces] == [BudgetExhausted, BudgetExhausted]


def test_a_single_change_cut_off_is_asked_again_without_the_logic_types(tmp_path, sources):
    """가상 변경 평가에서 가장 단순한 값 변경의 답이 3번 중 2번 잘려 답 없이 사람에게 갔다.

    로직 유형 질문이 답을 길게 만들어서, 한 곳짜리 묶음의 답이 잘리면 그 질문만 빼고 다시 묻는다.
    """
    line = "Other Drugs, Quasi drugs : Up to 1 month supply"
    hunk = {"op": "replace", "removed": [line.replace("1", "2")], "added": [line]}
    hunk |= {"context_before": [], "context_after": []}
    outcome = Outcome(JP, sources[JP].url, "changed", lines=[], hunks=[hunk])
    answer = item(1, "VALUE_CHANGED", line, "days_supply_limit", old="2", new="1", unit="months")
    asked = []

    def handler(request):
        body = json.loads(request.content)
        long = "Standard logic types" in body["messages"][0]["content"]
        asked.append((long, body["max_tokens"]))
        choice = {
            "message": {"content": "" if long else json.dumps({"items": [answer]})},
            "finish_reason": "length" if long else "stop",
        }
        usage = {"prompt_tokens": 1000, "completion_tokens": 40_000 if long else 300}
        reply = {"model": body["model"], "provider": "Nvidia", "choices": [choice]}
        return httpx.Response(200, json={**reply, "usage": usage})

    client = LlmClient(
        "test-key",
        httpx.Client(transport=httpx.MockTransport(handler)),
        Budget(tmp_path / "usage.json", 10, today="2026-12-02"),
        models=(PRIMARY,),
        sleep=lambda seconds: None,
        clock=lambda: 0.0,
    )
    result = triage([outcome], None, None, sources, client, NOW, logic_types=LOGIC_TYPES)
    assert asked == [(True, 40_000), (False, 24_000)]
    (entry,) = result.needs_review
    assert (entry["llm"]["old_value"], entry["llm"]["new_value"]) == ("2", "1")
    assert "ai_logic_type" not in entry  # 유형은 대응표가 정한다


def test_prompt_holds_only_the_page_changes_and_rules(sources, page):
    outcome = page_change(sources, page, EN, "ncd_en_2025-03-13", "ncd_en_2025-05-11")
    messages = build_messages(sources[EN], sources[EN].url, build_items(outcome, None), [])
    system, user = (m["content"] for m in messages)
    assert "carrying medicines into Japan" in system
    assert user.splitlines()[:2] == [f"Page: {EN} ({sources[EN].url})", "Country: JP"]
    assert "- none" in user and "Change 1" in user
    assert "+ You should apply at least 14 days prior to your travel." in user


@pytest.mark.parametrize(
    ("before", "after", "same"),
    [
        ("apply 14 days before", "apply 14days before", True),
        ("within 3 months", "within 6 months", False),
        ("From January 6th", "From January 16th", True),  # 날짜는 규칙 숫자가 아니다
        ("10% or less", "10 % or less", True),
        ("50g以内", "", False),
        ("※この取り扱いは平成31年1月1日から適用されます。", "", True),  # 일본어 날짜의 '日'
        ("", "令和2年9月1日以降、輸入確認証を取得", True),
        ("14日前までに申請", "7日前までに申請", False),  # 날짜가 아닌 일수는 본다
    ],
)
def test_numbers_with_rule_units(before, after, same):
    assert (unit_numbers([before]) == unit_numbers([after])) is same


def test_answer_that_contradicts_itself_goes_to_people(tmp_path, sources):
    # 2026-12-02 평가: ERNIE가 수입확인증 시행(2020-09-01)을 '문구만'이라 하면서 시행일을 적었다.
    hunk = {
        "op": "insert",
        "removed": [],
        "added": ["From September 1, the import confirmation replaces the old certificate."],
        "context_before": [],
        "context_after": [],
    }
    outcome = Outcome(EN, sources[EN].url, "changed", lines=[], hunks=[hunk])
    answer = item(1, "WORDING_ONLY", hunk["added"][0])
    answer["effective_from"] = "2020-09-01"
    client, _ = fake_model(tmp_path, {EN: [answer]})
    result = triage([outcome], None, None, sources, client, NOW)
    assert result.dismissed == [] and reasons(result) == ["LLM_INCONSISTENT"]


@pytest.mark.parametrize(
    ("overlap", "effective_until", "period_relation"),
    [
        (True, "2026-11-30", "ENDED_BEFORE_PROPOSED_START"),
        (True, "2026-12-01", "POTENTIAL_OVERLAP"),
        (True, None, "UNKNOWN"),
        (False, None, None),
    ],
)
def test_new_rule_compares_another_official_source(
    tmp_path, sources, overlap, effective_until, period_relation
):
    quote = "Tapentadol is a narcotic: you need a permit before you enter Japan."
    existing = {
        "regulation_id": "jp-existing",
        "rule_id": "jp-existing:tapentadol" if overlap else "jp-existing:*",
        "country": "JP",
        "direction": "IMPORT",
        "ingredient_inn": "tapentadol" if overlap else "*",
        "condition_type": "approval_required" if overlap else "days_supply_limit",
        "source_ids": [JP],
        "effective_until": effective_until,
        "applies_to": None if overlap else {"type": "DESTINATION_CLASS"},
    }
    outcome = Outcome(
        EN,
        sources[EN].url,
        "changed",
        lines=[],
        hunks=[
            {
                "op": "insert",
                "removed": [],
                "added": [quote],
                "context_before": [],
                "context_after": [],
            }
        ],
    )
    finding = item(1, "NEW_RULE", quote, "approval_required", "tapentadol")
    finding["effective_from"] = "2026-12-01"
    client, _ = fake_model(tmp_path, {EN: [finding]})
    ruleset = RuleSet(rules=[existing], format="policy-source")
    result = triage([outcome], None, ruleset, sources, client, NOW)

    if overlap:
        assert result.changes == []
        [review] = result.needs_review
        assert review["reason"] == "EXISTING_POLICY_COMPARISON"
        [candidate] = review["policy_candidates"]
        assert candidate["regulation_id"] == "jp-existing"
        assert candidate["source_ids"] == [JP]
        assert candidate["period_relation"] == period_relation
    else:
        [change] = result.changes
        assert change["op"] == "ADD"
        assert result.needs_review == []
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []


def test_policy_candidates_above_prompt_limit_go_to_review(tmp_path, sources):
    quote = "Tapentadol is a narcotic: you need a permit before you enter Japan."
    outcome = Outcome(
        EN,
        sources[EN].url,
        "changed",
        lines=[],
        hunks=[
            {
                "op": "insert",
                "removed": [],
                "added": [quote],
                "context_before": [],
                "context_after": [],
            }
        ],
    )
    ruleset = RuleSet(
        format="policy-source",
        rules=[
            {
                "regulation_id": f"jp-{index:02}",
                "rule_id": f"jp-{index:02}:tapentadol",
                "country": "JP",
                "direction": "IMPORT",
                "ingredient_inn": "tapentadol",
                "condition_type": "approval_required",
                "source_ids": [JP],
            }
            for index in range(31)
        ],
    )
    client, _ = fake_model(
        tmp_path, {EN: [item(1, "NEW_RULE", quote, "approval_required", "tapentadol")]}
    )
    result = triage([outcome], None, ruleset, sources, client, NOW)

    assert result.changes == []
    [review] = result.needs_review
    assert "누락 후보: jp-30" in review["note"]
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []


def test_triage_escalates_a_type_missing_from_the_base_capabilities(tmp_path, sources):
    capabilities = Capabilities.parse(
        json.dumps(
            {
                "ruleTypes": [
                    {
                        "ruleType": "prohibited",
                        "description": "기준 커밋의 금지 규칙",
                        "acceptedTargets": ["INGREDIENTS"],
                        "parameters": {},
                        "possibleInputs": [],
                    }
                ]
            }
        )
    )
    quote = "Tapentadol is a narcotic: you need a permit before you enter Japan."
    outcome = Outcome(
        EN,
        sources[EN].url,
        "changed",
        lines=[],
        hunks=[
            {
                "op": "insert",
                "removed": [],
                "added": [quote],
                "context_before": [],
                "context_after": [],
            }
        ],
    )
    client, _ = fake_model(
        tmp_path, {EN: [item(1, "NEW_RULE", quote, "approval_required", "tapentadol")]}
    )

    result = triage([outcome], None, None, sources, client, NOW, capabilities=capabilities)

    assert result.changes == []
    [review] = result.needs_review
    assert review["type"] == "NEW_CONDITION_TYPE"
    messages = build_messages(sources[EN], sources[EN].url, [], [], capabilities)
    assert "기준 커밋의 금지 규칙" in messages[0]["content"]


def test_build_messages_uses_only_valid_policy_evidence_ids(sources):
    rule = {
        "rule_id": "rule",
        "regulation_id": "rule",
        "condition_type": "unconditional",
        "ingredient_inn": "*",
        "source_ids": ["fallback"],
        "policy_record": {
            "evidence": [
                {},
                None,
                {"sourceId": " "},
                {"sourceId": 42},
                {"sourceId": "valid"},
                {"sourceId": "valid"},
            ],
        },
    }
    messages = build_messages(sources[EN], sources[EN].url, [], [rule])
    assert "evidence=['valid']" in messages[-1]["content"]

    rule["policy_record"]["evidence"] = [{"locator": "§1"}]
    messages = build_messages(sources[EN], sources[EN].url, [], [rule])
    assert "evidence=['fallback']" in messages[-1]["content"]


# 표준 로직 유형 선택 ----------------------------------------------------------------------
LOGIC_TYPES = load_logic_types(Path(__file__).resolve().parents[2] / "data" / "policies")


@pytest.mark.parametrize(
    ("chosen", "reason", "expected"),
    [
        (
            "V3_per_substance_total_cap",
            "총량 한도다",
            ("V3_per_substance_total_cap", "총량 한도다"),
        ),
        ("V3_per_substance_total_cap", "7일 한도다", ("V3_per_substance_total_cap", None)),
        ("NONE", "맞는 유형이 없다", (None, "맞는 유형이 없다")),
        ("Z9_unknown", "목록 밖", None),
    ],
)
def test_the_model_picks_a_logic_type_in_the_same_call(tmp_path, sources, chosen, reason, expected):
    assert len(LOGIC_TYPES) == 14
    line = "The certificate must be issued within 3 months."
    hunk = {"op": "replace", "removed": [], "added": [line], "context_before": []}
    outcome = Outcome(
        EN, sources[EN].url, "changed", lines=[], hunks=[{**hunk, "context_after": []}]
    )
    answer = {
        **item(1, "NEW_RULE", line, "NOT_IN_ENGINE"),
        "logic_type": chosen,
        "logic_type_reason": reason,
    }
    client, pages = fake_model(tmp_path, {EN: [answer]})
    result = triage([outcome], None, None, sources, client, NOW, logic_types=LOGIC_TYPES)
    assert pages == [EN]
    (entry,) = result.needs_review
    choice = entry.get("ai_logic_type")
    assert (choice and (choice["id"], choice["reason"])) == expected
    assert errors("check-result", build_report(NOW, [outcome], llm=result)) == []
