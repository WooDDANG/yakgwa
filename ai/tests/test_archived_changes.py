"""실제 보관본으로 확인하는 시나리오.

출처: 인터넷 아카이브(Wayback Machine)의 일본 공식 페이지 원문.
docs/research/약과 서비스 AI 관련 조사 및 연구.md 6장의 사례 A·D·E와 의미 없는 변경(S7).
"""

from checker.extract import html_blocks
from checker.normalize import normalize_blocks
from checker.pipeline import analyze


def lines_of(source, raw):
    return normalize_blocks(html_blocks(raw, source.selectors), source.ignore, source.strip)[0]


def all_text(hunks):
    return "\n".join(line for h in hunks for line in h["removed"] + h["added"])


def test_every_archived_layout_is_readable(sources, page):
    # 2019~2025년의 세 가지 화면 구조 모두에서 본문을 찾는다.
    for name, source_id in [
        ("ncd_en_2024-07-12", "ncd-application-en"),  # div#main
        ("ncd_en_2025-05-11", "ncd-application-en"),  # div.main
        ("ncd_jp_shinsei5_2019-12-23", "ncd-application-jp"),  # div#shinsei_content
        ("mhlw_tp_2022-12-03", "mhlw-personal-import"),  # main#content
    ]:
        blocks = html_blocks(page(name), sources[source_id].selectors)
        assert blocks and len(blocks) > 30, name


def test_s7_mhlw_statistics_link_is_noise(sources, page):
    # HTML은 바뀌었지만 본문 차이는 연도별 통계 링크 한 줄뿐이다.
    src = sources["mhlw-personal-import"]
    old = lines_of(src, page("mhlw_tp_2022-12-03"))
    outcome = analyze(src, page("mhlw_tp_2023-02-18"), old, previous_raw_sha256="different")
    assert outcome.status == "noise_only"
    assert outcome.hunks == []


def test_s7_holiday_notice_is_ignored_but_reworded_sentence_is_flagged(sources, page):
    src = sources["ncd-application-en"]
    old = lines_of(src, page("ncd_en_2025-03-13"))
    outcome = analyze(src, page("ncd_en_2025-05-11"), old)
    text = all_text(outcome.hunks)
    assert "Golden Week" not in text and "closed" not in text
    # 연락 문장만 바뀌었다(14일 기준은 그대로). 코드로는 의미를 알 수 없으므로 검토로 보낸다.
    assert outcome.status == "changed"
    assert len(outcome.hunks) == 1
    assert "14 days" in text


def test_real_change_2024_cannabis_update_is_detected(sources, page):
    # 사례 D·E: 진단서 '발행 후 3개월 이내' 조건과 성분 예시 추가.
    src = sources["ncd-application-en"]
    old = lines_of(src, page("ncd_en_2024-07-12"))
    outcome = analyze(src, page("ncd_en_2024-12-14"), old)
    text = all_text(outcome.hunks)
    assert outcome.status == "changed"
    assert "within 3 months" in text
    assert "Pseudoephedrine" in text
    # 휴일 공지와 "new!"/"NEW!" 표시 변경은 잡음으로 빠진다.
    assert "CLOSED" not in text and "NEW!" not in text and "new!" not in text


def test_real_change_2020_stimulant_raw_material_permit_is_detected(sources, page):
    # 사례 A: 각성제 원료 의약품이 '휴대 반입 불가'에서 '사전 허가제'로 바뀜(2020-04-01).
    src = sources["ncd-application-jp"]
    old = lines_of(src, page("ncd_jp_shinsei5_2019-12-23"))
    outcome = analyze(src, page("ncd_jp_shinsei5_2020-03-30"), old)
    text = all_text(outcome.hunks)
    assert outcome.status == "changed"
    assert "覚醒剤原料" in text
    assert any(
        "携帯による輸入(輸出)はできません" in line for h in outcome.hunks for line in h["removed"]
    )


def test_unchanged_page_is_unchanged(sources, page):
    src = sources["ncd-application-en"]
    raw = page("ncd_en_2025-05-11")
    old = lines_of(src, raw)
    from checker.pipeline import sha256

    assert analyze(src, raw, old, previous_raw_sha256=sha256(raw)).status == "unchanged"


def test_missing_content_area_is_a_layout_alert(sources):
    src = sources["ncd-application-en"]
    outcome = analyze(src, b"<html><body><p>redesigned</p></body></html>", ["old"])
    assert outcome.status == "error"
    assert outcome.alerts[0]["type"] == "LAYOUT_CHANGED"
