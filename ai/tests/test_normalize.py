import re

from checker.normalize import normalize_blocks, normalize_line


def test_full_width_digits_and_spaces_are_unified():
    assert normalize_line("　処方箋薬は　１ヶ月分　以内 ") == "処方箋薬は 1か月分 以内"


def test_month_spellings_are_unified():
    for spelling in ("2ヶ月", "2ケ月", "2カ月", "2か月", "２ヵ月".replace("ヵ", "カ")):
        assert normalize_line(spelling) == "2か月"


def test_zero_width_characters_are_removed():
    assert normalize_line("Pseudo​ephedrine") == "Pseudoephedrine"


def test_strip_markers_and_ignore_lines():
    kept, dropped = normalize_blocks(
        ["FAQ NEW!", "Our offices will be closed on May 3rd", "Apply 14 days before travel"],
        ignore=[re.compile("(?i)offices? will be closed")],
        strip=[re.compile(r"(?i)\s*new!")],
    )
    assert kept == ["FAQ", "Apply 14 days before travel"]
    assert dropped == ["Our offices will be closed on May 3rd"]
