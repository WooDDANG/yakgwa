"""목록 항목이 바뀐 구간에 목록 제목을 붙여 모델에게 보내는지 확인한다.

항목 하나('Mesocarb')만 보면 금지 목록인지 허가 목록인지 알 수 없어, 실제 모델이 금지 성분을
허가 필요(과소판정)로 제안한 적이 있다(2026-12-06 실측).
"""

import re

from checker.config import Source
from checker.diff import line_diff
from checker.extract import html_blocks
from checker.normalize import normalize_blocks
from checker.pipeline import analyze
from checker.triage import build_items, build_messages, verify

SOURCE = Source(
    id="demo",
    country="JP",
    url="https://example.test/page.html",
    kind="html",
    selectors=("div#main",),
    strip=(re.compile(r"(?i)\s*new!"),),
)


def page(prohibited: list[str], permit: list[str]) -> bytes:
    def items(names):
        return "".join(f"<li>{name}</li>" for name in names)

    return f"""<html><body><div id="main">
    <h2>Prohibited Substances <span>NEW!</span></h2>
    <p>No individual travelers can import medicines including the following substances;</p>
    <ul>{items(prohibited)}</ul>
    <h2>Narcotics</h2>
    <p>You need to get a permission before you enter Japan for:</p>
    <ul>{items(permit)}</ul>
    <p>Other text.</p>
    </div></body></html>""".encode()


def lines_of(raw: bytes) -> list[str]:
    lines, _ = normalize_blocks(html_blocks(raw, SOURCE.selectors), SOURCE.ignore, SOURCE.strip)
    return lines


def test_added_list_item_carries_its_list_title():
    old = page(["Heroin"], ["Morphine"])
    new = page(["Heroin", "Mesocarb"], ["Morphine", "Tapentadol"])
    outcome = analyze(SOURCE, new, lines_of(old))
    titles = {tuple(h["added"]): h.get("list_title") for h in outcome.hunks}
    assert titles[("Mesocarb",)].startswith("Prohibited Substances — No individual travelers")
    assert titles[("Tapentadol",)].startswith("Narcotics — You need to get a permission")


def test_same_item_text_in_two_lists_gets_each_list_title():
    old = page(["Heroin"], ["Heroin"])
    new = page(["Heroin", "Codeine"], ["Heroin", "Codeine"])
    hunks = analyze(SOURCE, new, lines_of(old)).hunks
    assert [h["list_title"].split(" — ")[0] for h in hunks] == [
        "Prohibited Substances",
        "Narcotics",
    ]


def test_removed_list_item_uses_the_neighbouring_item_title():
    old = page(["Heroin", "Methaqualone"], ["Morphine"])
    new = page(["Heroin"], ["Morphine"])
    (hunk,) = analyze(SOURCE, new, lines_of(old)).hunks
    assert hunk["removed"] == ["Methaqualone"]
    assert hunk["list_title"].startswith("Prohibited Substances")


def test_paragraph_change_has_no_list_title():
    old = page(["Heroin"], ["Morphine"]).replace(b"Other text.", b"Other words.")
    (hunk,) = analyze(SOURCE, old, lines_of(page(["Heroin"], ["Morphine"]))).hunks
    assert "list_title" not in hunk


def test_line_diff_without_titles_is_unchanged():
    (hunk,) = line_diff(["a", "b"], ["a", "c"])
    assert set(hunk) == {"op", "removed", "added", "context_before", "context_after"}


def test_prompt_shows_list_title_but_quote_check_ignores_it():
    old = page(["Heroin"], ["Morphine"])
    outcome = analyze(SOURCE, page(["Heroin", "Mesocarb"], ["Morphine"]), lines_of(old))
    (item,) = build_items(outcome, None)
    prompt = build_messages(SOURCE, SOURCE.url, [item], [])[1]["content"]
    assert "  List: Prohibited Substances — No individual travelers" in prompt
    assert item.as_change()["list_title"] == item.list_title
    quoting_title = {
        "kind": "NEW_RULE",
        "condition_type": "PROHIBITED",
        "ingredient": "mesocarb",
        "old_value": "",
        "new_value": "",
        "unit": "",
        "effective_from": "",
        "quote": "No individual travelers can import medicines",
    }
    assert verify(quoting_title, item)["quote_found"] is False
