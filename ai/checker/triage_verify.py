"""분류(triage) 모델 응답의 정규화와 코드 검증."""

from __future__ import annotations

import re
import unicodedata
from datetime import date

from checker.capabilities import NOT_IN_ENGINE, RULE_TYPES, Capabilities, engine_condition
from checker.normalize import squash
from checker.source_checks import _clean
from checker.tables import _GREEK, clean
from checker.tables import number as parse_number
from checker.triage_models import (
    DAYS_OF,
    DISMISS_KINDS,
    FIELDS,
    MIN_QUOTE_CHARS,
    NO_LOGIC_TYPE,
    RULE_KINDS,
    Item,
)

# 규칙에 쓰이는 단위가 붙은 숫자(기간·함량·양). "January 6th", "10MB"는 해당하지 않는다.
_UNIT_NUMBER = re.compile(
    r"(\d+(?:\.\d+)?)\s*(%|ppm|mg|μg|µg|ml|g(?![a-z])|days?(?![a-z])|weeks?(?![a-z])|"
    r"months?(?![a-z])|years?(?![a-z])|日分|日|週間|か月|年分|錠|カプセル|包)"
)

# 날짜는 기간이 아니다: "令和2年9月1日", "平成31年1月1日", "9月1日", "2020年4月"의
# '日'·'年'은 빼고 본다.
_DATES = re.compile(
    r"(?:(?:令和|平成|昭和)\s*\d+|\d{4})\s*年(?:\s*\d+\s*月(?:\s*\d+\s*日)?)?|\d+\s*月\s*\d+\s*日"
)


def unit_numbers(lines: list[str]) -> set[tuple[str, str]]:
    text = _DATES.sub(" ", unicodedata.normalize("NFKC", " ".join(lines)))
    return {(str(float(n)), unit.rstrip("s")) for n, unit in _UNIT_NUMBER.findall(text.lower())}


# 기간 단위(unit_numbers의 단위) → 일수. 모델은 "2 weeks"를 규칙 단위인 14 days로 옮겨 답하기도 한다
_PERIOD_DAYS = {"day": 1, "日分": 1, "日": 1, "week": 7, "週間": 7, "month": 30, "か月": 30}


def same_numbers(before: set[tuple[str, str]], after: set[tuple[str, str]]) -> bool:
    """`unit_numbers`의 두 결과가 같은 숫자인가. 기간은 일수로 옮겨 본다("2 month" = "60 days")."""

    def in_days(numbers: set[tuple[str, str]]) -> set[tuple[str, str]]:
        return {
            (str(float(n) * _PERIOD_DAYS[unit]), "day") if unit in _PERIOD_DAYS else (n, unit)
            for n, unit in numbers
        }

    return in_days(before) == in_days(after)


def _quoted_days(quote: str) -> set[float]:
    """인용문에 나온 기간을 일수로 옮긴 값("more than 2 weeks supply" → {14.0})."""
    return {
        float(number) * _PERIOD_DAYS[unit]
        for number, unit in unit_numbers([quote])
        if unit in _PERIOD_DAYS
    }


# 규정의 효력을 정하는 말(#213): 금지·허가 표현과 규제 대상 이름. 이 말이 구간 앞뒤에서
# 생기거나 사라지면 모델이 '문구만 바뀜'이라 해도 사람에게 보낸다(숫자 보호와 같은 방식).
# 2026-12-06 재실행에서 모델이 WORDING_ONLY로 넘긴 A-2(허가 대상에 각성제 원료 추가)와
# B-6(각성제 원료·에페드린 수입 금지 문장 삭제)이 근거다. 위에서부터 찾고 찾은 곳은 지워서
# '覚醒剤原料' 안의 '覚醒剤'을 따로 세지 않는다.
# 영어는 명시적 금지와 규제 대상 이름만 본다. 허가 기관 페이지라 'permit'·'approved'·
# 'cannot'이 신청 안내(메일 장애, 신청서 작성 요령)에 늘 나와서, 넣으면 평가 잡음 31곳 중
# 4곳을 사람에게 보냈다. 지금 목록은 일본어·영어 보관본 11쌍의 잡음 31곳 중 0곳, 규정 변경
# 8곳 중 6곳에 걸린다(2026-12-06 측정). 같은 말이 양쪽에 있으면 개수·순서는 보지 않는다.
_RULE_TERMS = tuple(
    (key, re.compile(pattern))
    for key, pattern in (
        # 금지가 부정으로 풀린 말. '금지' 앞에서 찾아 지운다.
        (
            "not banned",
            r"禁止(?:されて|され|して)?(?:いません|いない|ません|ない)|"
            r"금지(?:되|하)지\s*않|\bnot (?:be )?(?:prohibited|forbidden|banned)\b",
        ),
        # 금지·불가
        ("ban", r"禁止|금지|prohibit\w*|forbid\w*|\bban(?:s|ned)?\b|illegal"),
        (
            "cannot",
            r"できません|できない|認められません|認められない|불가(?!피|결)|할 수 없|"
            r"\bnot (?:be )?(?:allowed|permitted)\b",
        ),
        ("punished", r"処罰|처벌|punish\w*|penalt\w*"),
        # 허가·승인
        ("permit", r"許可|허가"),
        ("approval", r"承認|승인"),
        # 규제 대상
        ("stimulant raw material", r"覚醒剤原料|각성제\s*원료|stimulants? raw materials?"),
        ("stimulant", r"覚醒剤|각성제|stimulants?\b"),
        ("narcotic", r"麻薬|마약|narcotics?\b"),
        ("psychotropic", r"向精神薬|향정신|psychotropics?\b"),
        ("cannabis", r"大麻|대마|cannabis|marijuana"),
        ("ephedrine", r"エフェドリン|에페드린|ephedrine"),
    )
)

# 성분명 대조용: term_key처럼 공백과 하이픈을 지운다.
_DASHES_AND_SPACES = re.compile(r"[\s\-‐‑‒–—―−]+")


def rule_terms(lines: list[str], ingredients: frozenset[str] = frozenset()) -> set[str]:
    """구간에 있는 규정 효력의 말(_RULE_TERMS의 key)과 규칙 성분명.

    ingredients는 이 출처를 인용하는 규칙의 성분명·별칭(term_key 형태)이다. 본문도
    term_key와 같이 제로폭 문자를 지우고(clean) 그리스 문자를 이름으로 바꿔 대조한다.
    """
    text = unicodedata.normalize("NFKC", clean(" ".join(lines))).casefold()
    text = text.replace("覚せい剤", "覚醒剤")  # 같은 법률 용어의 옛 표기
    compact = _DASHES_AND_SPACES.sub("", text.translate(_GREEK))
    found = {name for name in ingredients if name in compact}
    for key, pattern in _RULE_TERMS:
        text, hits = pattern.subn(" ", text)
        if hits:
            found.add(key)
    return found


# 규칙에 쓰이지 않는 단위(파일 크기). 이 단위의 값은 '규칙 아님' 답과 어긋나지 않는다
NOT_RULE_UNITS = frozenset({"b", "byte", "bytes", "kb", "mb", "gb", "tb", "kib", "mib", "gib"})


def contradicts_itself(finding: dict) -> bool:
    """'규칙 아님'·'문구만'이라면서 시행일·조건 유형·값을 적은 답(2026-12-02 평가의 ERNIE B1).

    값의 단위가 파일 크기(MB 등)면 값은 보지 않는다. 가상 변경 평가에서 메일 첨부 한도
    10MB→20MB를 모델이 '규칙 아님'이라 하면서 값을 적어 3번 중 2번 사람에게 갔다. 두 값이
    같은 기간("2 months"와 "60 days")이면 값이 안 바뀌었다는 말이라 어긋나지 않는다.
    """
    values = [
        finding[f"{which}_value"]
        for which in ("old", "new")
        if finding[f"{which}_unit"].strip().lower() not in NOT_RULE_UNITS
    ]
    stated = any(values) and not same_period(finding)
    return bool(finding["effective_from"] or stated) or finding["condition_type"] not in (
        "",
        "NONE",
    )


def _number(text: str) -> int | float | None:
    try:
        return parse_number(text)
    except ValueError:
        return None


def normalise_finding(raw: dict, capabilities: Capabilities | None = None) -> dict:
    finding = {key: str(raw.get(key) or "").strip() for key in FIELDS if key != "change"}
    finding["change"] = raw.get("change")
    finding["ingredient"] = finding["ingredient"].lower()
    finding["condition_type"] = condition_of(finding["condition_type"], capabilities)
    if "old_unit" not in raw and "new_unit" not in raw:  # 단위가 하나뿐인 저장해 둔 예전 답
        finding["old_unit"] = finding["new_unit"] = str(raw.get("unit") or "").strip()
    # 한쪽 단위만 적었으면 두 값이 같은 단위라는 뜻으로 본다(규칙의 값과 다르면 붙지 않는다)
    finding["old_unit"] = finding["old_unit"] or finding["new_unit"]
    finding["new_unit"] = finding["new_unit"] or finding["old_unit"]
    # 보고서를 읽는 쪽이 쓰는 단위는 새 값의 것이다(삭제처럼 새 값이 없으면 이전 값의 것)
    finding["unit"] = finding["new_unit"] if finding["new_value"] else finding["old_unit"]
    return finding


def logic_type_of(raw: dict, item: Item, logic_types: list[dict]) -> dict | None:
    """모델이 고른 표준 로직 유형. 목록 밖 ID는 버리고(None), "NONE"은 id가 없는 선택이다.

    까닭은 모델이 쓴 문장이다. 원문에 없는 숫자나 내부 코드가 있으면 버리고 비워 둔다.
    """
    chosen = str(raw.get("logic_type") or "").strip()
    names = {row["canonical_id"]: row["name_ko"] for row in logic_types}
    if chosen != NO_LOGIC_TYPE and chosen not in names:
        return None
    evidence = [*item.removed, *item.added, *item.context_before, *item.context_after]
    reason = _clean(str(raw.get("logic_type_reason") or ""), evidence)
    if reason and any(name in reason for name in names):
        reason = None
    return {
        "id": chosen if chosen in names else None,
        "name_ko": names.get(chosen),
        "reason": reason,
    }


def condition_of(name: str, capabilities: Capabilities | None = None) -> str:
    """모델이 적은 조건 유형을 판정 엔진의 ruleType으로 맞춘다.

    저장해 둔 예전 답의 이름(PERMIT_REQUIRED 등)은 옮기고, 엔진에 없는 이름(예전의
    DOCUMENT_REQUIRED·OTHER나 스키마를 어긴 이름)은 엔진에 없는 유형(NOT_IN_ENGINE)으로 본다.
    빈 값과 NONE은 그대로다.
    """
    condition = engine_condition(name)
    known = RULE_TYPES if capabilities is None else capabilities.rule_types
    if condition in ("", "NONE", *known):
        return condition
    return NOT_IN_ENGINE


def _quote_place(quote: str, item: Item, changed: list[str]) -> str | None:
    """인용이 나온 자리: "changed"(바뀐 줄과 겹침), "nearby"(앞뒤의 그대로인 글만), None(없음).

    글은 페이지 순서(앞 글, 바뀐 줄, 뒤 글)로 잇는다. 한 문장이 두 줄로 나뉘어 있어도
    ("…products containing CBD into" 다음 줄 "Japan.") 이어진 인용을 찾는다.
    """
    head, middle = squash("\n".join(item.context_before)), squash("\n".join(changed))
    text = head + middle + squash("\n".join(item.context_after))
    place, start = None, text.find(quote) if quote else -1
    while start != -1:
        if start < len(head) + len(middle) and start + len(quote) > len(head):
            return "changed"
        place, start = "nearby", text.find(quote, start + 1)
    return place


def verify(finding: dict, item: Item) -> dict:
    """코드 검사. 하나라도 False면 changes로 보내지 않는다."""
    kind = finding["kind"]
    quote = squash(finding["quote"])
    whole_lines = {squash(line) for line in item.removed + item.added}
    long_enough = len(quote) >= MIN_QUOTE_CHARS or quote in whole_lines
    if kind in DISMISS_KINDS:
        places = [_quote_place(quote, item, lines) for lines in (item.added, item.removed)]
        checks = {"quote_found": long_enough and any(places)}
    else:
        place = _quote_place(quote, item, item.removed if kind == "RULE_REMOVED" else item.added)
        checks = {"quote_found": long_enough and place is not None}
        if checks["quote_found"]:  # 규칙 변경의 근거는 바뀐 줄에 있어야 한다
            checks["quote_in_change"] = place == "changed"
    which = "old" if kind == "RULE_REMOVED" else "new"
    value = finding[f"{which}_value"]
    for name in ("old_value", "new_value"):
        if finding[name] and _number(finding[name]) is None:
            checks["values_are_numbers"] = False
    if value and (parsed := _number(value)) is not None:
        quote_text = unicodedata.normalize("NFKC", finding["quote"])
        pattern = rf"(?<![\d.]){re.escape(str(parsed))}(?![\d])"
        found = re.search(pattern, quote_text) is not None
        # 기간 값은 단위를 옮겨도 인용문의 기간과 같으면 된다(14 days ↔ "2 weeks")
        days = DAYS_OF.get(finding[f"{which}_unit"].lower())
        if not found and days is not None:
            found = parsed * days in _quoted_days(finding["quote"])
        checks["number_in_quote"] = found
    if finding["effective_from"]:
        try:
            date.fromisoformat(finding["effective_from"])
        except ValueError:
            checks["date_valid"] = False
    if kind in RULE_KINDS:
        checks["condition_type_given"] = finding["condition_type"] not in ("", "NONE")
    return checks


def _period_relation(existing_end: str | None, proposed_start: str) -> str:
    """기존 규정의 종료일은 포함한다. 후보 시행일을 확인하기 전에는 검토를 생략하지 않는다."""
    if not existing_end or not proposed_start:
        return "UNKNOWN"
    try:
        ended = date.fromisoformat(existing_end) < date.fromisoformat(proposed_start)
    except ValueError:
        return "UNKNOWN"
    return "ENDED_BEFORE_PROPOSED_START" if ended else "POTENTIAL_OVERLAP"


def _in_unit(text: str, unit: str, rule_unit: str | None) -> float | None:
    """모델 답의 값을 규칙 단위로 옮긴다. 옮길 수 없으면 None."""
    number = _number(text) if text else None
    if number is None:
        return None
    unit = unit.strip().lower()
    if unit == (rule_unit or "").lower():
        return number
    if rule_unit == "days" and unit in DAYS_OF:
        return number * DAYS_OF[unit]
    return None


def same_period(finding: dict) -> bool:
    """모델 답의 이전 값과 새 값이 같은 기간인가("2 months" → "60 days")."""
    old, new = (
        _in_unit(finding[f"{which}_value"], finding[f"{which}_unit"], "days")
        for which in ("old", "new")
    )
    return old is not None and old == new
