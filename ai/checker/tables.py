"""표 출처를 행 단위로 읽는다.

- 통제물질 목록 PDF(ncd_controlled_substances): 성분명 | 분류 | 금지 표시(✔)
- 향정신약 수량 표 PDF(ncd_psychotropic_limits): 성분명과 휴대 가능 총량

행은 JSON으로 저장할 수 있는 dict다. key와 aliases는 판끼리 행을 맞추고 규칙의 성분과
대조할 때 쓴다. page와 text는 근거를 보여 주는 용도라 비교하지 않는다.
표 밖의 글(제목, 판 날짜, 범례)은 frame 줄로 따로 돌려준다.
"""

from __future__ import annotations

import copy
import functools
import io
import re
import unicodedata
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field

# 목록의 분류 기호(*1). S(각성제)는 범례에 없지만 암페타민·메스암페타민 행에 쓰인다.
CATEGORIES = {
    "N": "narcotic",
    "P": "psychotropic",
    "SRM": "stimulant raw material",
    "S": "stimulant",
    "C": "cannabis",
    "O": "opium",
}
# 금지 표시(*2). 판마다 기호가 다르다: 2021년 ✓와 -, 2023년 ✔와 ー, 2024년 ✔와 ―.
_YES = {"✓", "✔", "✔️", "○", "〇", "●"}
_NO = {"", "-", "‐", "‑", "‒", "–", "—", "―", "ー", "−", "─"}

_ZERO_WIDTH = re.compile("[​‌‍⁠﻿]")
_SPACES = re.compile(r"\s+")
_DASHES = re.compile(r"[-‐‑‒–—―−]")
_GREEK = str.maketrans(
    {"α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ω": "omega", "μ": "mu"}
)
_TRAILING_QUALIFIER = re.compile(r"\s*\([^()]*\)\s*$")  # "Cannabis (Has the shape ...)"
_EXCLUSION = re.compile(r"containing\s+(\d+(?:\.\d+)?)\s*%\s*or\s+less", re.IGNORECASE)
_INN = re.compile(r"\bINN\s*:\s*([^()]+)", re.IGNORECASE)
_EXAMPLES = re.compile(r"\bEx\.\s*([^()]+)")  # "(Ex. Pethidine, Properidine)"
# 염 예외 표시: 2024년 판은 "**", 2021년 판은 "*2"(범례 2번).
_SALTS_MARK = re.compile(r"\s*(\*\*|\*2|※2?)$")
# "Heroin, other morphine ester"의 "other morphine ester"처럼 성분명이 아닌 나열 항목.
_GENERIC = re.compile(r"^(other|its|and|their)\b", re.IGNORECASE)
_MONTHS = (
    "January February March April May June July August September October November December"
).split()
# "12 December. 2024", "31 May, 2023", "7. Aug. 2020"
_DATE = re.compile(
    r"\b(\d{1,2})\.?\s+(" + "|".join(m[:3] for m in _MONTHS) + r")[a-z]*\.?,?\s+(\d{4})\b"
)
# 두 단 수량 표의 단 머리글("Schedule II", "Schedule III")이 다음 성분명 앞에 붙어 읽힌다.
_SCHEDULE_HEADING = re.compile(r"^Schedule\s+(?:I{1,3}|IV)\s+(?=\S)")
_AMOUNT = re.compile(r"([A-Za-z][A-Za-z' \-]*?)\s+(\d+(?:\.\d+)?)\s*(mg|g)\b")


@dataclass
class TableParse:
    rows: list[dict]
    frame: list[str]  # 표 밖의 글(페이지마다 반복되는 줄은 한 번만)
    problems: list[str] = field(default_factory=list)  # 사람이 확인해야 할 칸
    edition: str | None = None  # 표에 적힌 판 날짜(YYYY-MM-DD)


def clean(text: str | None) -> str:
    """전각 문자(NFKC)와 보이지 않는 문자를 정리한다. 줄바꿈은 남긴다."""
    return _ZERO_WIDTH.sub("", unicodedata.normalize("NFKC", text or ""))


def one_line(text: str) -> str:
    return _SPACES.sub(" ", text).strip()


def _squash(text: str) -> str:
    return _SPACES.sub("", clean(text)).casefold()


def term_key(term: str) -> str:
    """성분명 대조용 키: 끝의 괄호 설명과 '**' 표시를 빼고, 공백·하이픈 없이 소문자로.

    그리스 문자는 이름으로 바꾼다. 판에 따라 "Alphameprodine"과 "α-meprodine"처럼 적는다.
    """
    term = one_line(clean(term)).rstrip("* ")
    term = _TRAILING_QUALIFIER.sub("", term)
    term = _squash(term).translate(_GREEK)
    return _DASHES.sub("", term)


def number(value: str | float) -> int | float:
    """10.0 대신 10처럼 쓴다(보고서와 원문 숫자 비교용)."""
    value = float(value)
    return int(value) if value.is_integer() else value


def split_names(name: str) -> list[str]:
    """쉼표로 나열된 이름을 나눈다. 괄호 안이나 숫자 사이(예: 2,2-)의 쉼표는 나누지 않는다."""
    parts: list[str] = []
    current: list[str] = []
    depth = 0
    for i, ch in enumerate(name):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
        between_digits = 0 < i < len(name) - 1 and name[i - 1].isdigit() and name[i + 1].isdigit()
        if ch == "," and depth == 0 and not between_digits:
            parts.append("".join(current))
            current = []
        else:
            current.append(ch)
    parts.append("".join(current))
    return [one_line(p) for p in parts if p.strip()]


def split_name_cell(cell: str) -> tuple[str, str]:
    """성분명 칸을 이름과 그 아래 줄의 괄호 주석으로 나눈다.

    칸 안의 줄바꿈은 이름이 길어서 생긴 것이라, 하이픈으로 끝난 줄은 공백 없이 잇는다.
    둘째 줄부터 '('로 시작하는 줄과 그 뒤는 주석이다(예: 함량 기준, INN).
    """
    lines = [line.strip() for line in clean(cell).split("\n") if line.strip()]
    name = ""
    note_lines: list[str] = []
    for i, line in enumerate(lines):
        if i > 0 and (note_lines or line.startswith("(")):
            note_lines.append(line)
        elif name.endswith("-"):
            name += line
        else:
            name = f"{name} {line}" if name else line
    note = one_line(" ".join(note_lines))
    if note.startswith("(") and note.endswith(")"):
        note = note[1:-1].strip()
    return one_line(name), note


def _unique(items: Iterable[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))


def substance_rows(
    cells: Iterable[Sequence], text_key: str | None = None
) -> tuple[list[dict], list[str]]:
    """표 칸 [쪽, 성분명, 분류, 금지 표시]을 행 dict로 바꾼다.

    읽지 못한 값은 버리지 않고 None으로 두고 problems에 적는다(행이 사라진 것처럼
    보이면 규칙 삭제 제안으로 이어지기 때문이다). text_key(PDF 전체 글)를 주면 성분명
    칸의 각 줄이 PDF 글에도 있는지 확인한다(표 추출 오류 교차 확인).
    """
    rows: list[dict] = []
    problems: list[str] = []
    for page, *cols in cells:
        if len(cols) < 3:
            problems.append(f"{page}쪽: 칸이 3개보다 적은 행 {cols!r}")
            continue
        name_cell, category_cell, mark_cell = (clean(c) for c in cols[:3])
        if one_line(name_cell).casefold() == "substance":  # 쪽마다 있는 머리글
            continue
        name, note = split_name_cell(name_cell)
        if not name:
            problems.append(f"{page}쪽: 성분명이 빈 행 {cols!r}")
            continue
        if text_key is not None:
            missing = [
                ln for ln in name_cell.split("\n") if ln.strip() and _squash(ln) not in text_key
            ]
            if missing:
                problems.append(f"{page}쪽 {name}: 표의 글이 PDF 본문에 없음 {missing!r}")
        salts_mark = _SALTS_MARK.search(name)
        salts_controlled = salts_mark is None  # 범례: 표시가 없으면 염도 규제 대상
        if salts_mark:
            name = name[: salts_mark.start()].rstrip()

        categories = [c for c in re.split(r"[\s,、/]+", one_line(category_cell)) if c]
        unknown = [c for c in categories if c not in CATEGORIES]
        if unknown or not categories:
            problems.append(f"{page}쪽 {name}: 알 수 없는 분류 {one_line(category_cell)!r}")

        mark = one_line(mark_cell)
        prohibited: bool | None = True if mark in _YES else False if mark in _NO else None
        if prohibited is None:
            problems.append(f"{page}쪽 {name}: 알 수 없는 금지 표시 {mark!r}")

        exclusion = _EXCLUSION.search(note)
        inn = _INN.search(note) or _INN.search(name)  # "Opium (INN:Opium powder, ...)"
        examples = _EXAMPLES.search(note)
        inn_names = [
            *(split_names(inn.group(1)) if inn else []),
            *(split_names(examples.group(1)) if examples else []),
        ]
        names = [n for n in split_names(name) if not _GENERIC.match(n)] or [name]
        aliases = _unique(term_key(n) for n in [*names, *inn_names])
        rows.append(
            {
                "key": aliases[0],
                "aliases": aliases,
                "name": name,
                "categories": categories,
                "prohibited": prohibited,
                "note": note,
                "exclusion_max_percent": number(exclusion.group(1)) if exclusion else None,
                "salts_controlled": salts_controlled,
                "page": page,
                "text": " | ".join(one_line(c) for c in (name_cell, category_cell, mark_cell)),
            }
        )
    _resolve_duplicate_keys(rows, problems)
    return rows, problems


def _resolve_duplicate_keys(rows: list[dict], problems: list[str]) -> None:
    """같은 key가 둘 이상이면 괄호 설명까지 넣은 이름으로 구별한다."""
    counts = Counter(row["key"] for row in rows)
    for row in rows:
        if counts[row["key"]] > 1:
            row["key"] = _squash(row["name"])
    for key, count in Counter(row["key"] for row in rows).items():
        if count > 1:
            problems.append(f"같은 성분명이 {count}번 나온다: {key}")


def edition_date(lines: Iterable[str]) -> str | None:
    """'12 December. 2024' 같은 판 날짜를 2024-12-12로 바꾼다."""
    for line in lines:
        match = _DATE.search(line)
        if match:
            day, month, year = match.groups()
            month_number = [m[:3] for m in _MONTHS].index(month) + 1
            return f"{year}-{month_number:02d}-{int(day):02d}"
    return None


def _pdf_pages(raw: bytes):
    import pdfplumber  # 무거운 의존성이라 PDF를 읽을 때만 불러온다

    return pdfplumber.open(io.BytesIO(raw))


def pdf_table_cells(raw: bytes) -> tuple[list[list], list[str], str]:
    """PDF의 표 칸([쪽, 칸...])과 표 밖의 글 줄, PDF 전체 글을 돌려준다."""
    cells: list[list] = []
    frame: list[str] = []
    full_text: list[str] = []
    with _pdf_pages(raw) as pdf:
        for number_, page in enumerate(pdf.pages, start=1):
            tables = page.find_tables()
            outside = page
            for table in tables:
                outside = outside.outside_bbox(table.bbox)
                cells.extend([number_, *row] for row in table.extract())
            frame.extend((outside.extract_text() or "").split("\n"))
            full_text.append(page.extract_text() or "")
    return cells, frame, "\n".join(full_text)


def _frame_lines(lines: Iterable[str]) -> list[str]:
    """쪽마다 반복되는 머리글·범례는 처음 한 번만 남긴다."""
    return _unique(one_line(clean(line)) for line in lines)


def controlled_substances_from_cells(
    cells: Iterable[Sequence], frame: Iterable[str], full_text: str | None = None
) -> TableParse:
    """표 칸과 표 밖의 글로 TableParse를 만든다(full_text가 있으면 교차 확인도 한다)."""
    text_key = _squash(full_text) if full_text is not None else None
    rows, problems = substance_rows(cells, text_key=text_key)
    frame_lines = _frame_lines(frame)
    return TableParse(rows, frame_lines, problems, edition_date(frame_lines))


def parse_controlled_substances(raw: bytes) -> TableParse:
    return controlled_substances_from_cells(*pdf_table_cells(raw))


def parse_psychotropic_limits(raw: bytes) -> TableParse:
    """향정신약 수량 표: 두 단으로 된 '성분명 총량 단위' 목록(표 선이 없어 글로 읽는다)."""
    rows: list[dict] = []
    frame: list[str] = []
    problems: list[str] = []
    with _pdf_pages(raw) as pdf:
        for number_, page in enumerate(pdf.pages, start=1):
            text = clean(page.extract_text() or "")
            for line in text.split("\n"):
                found = _AMOUNT.findall(line)
                rest = one_line(_AMOUNT.sub(" ", line))
                if any(ch.isdigit() for ch in rest):
                    problems.append(f"{number_}쪽: 읽지 못한 수량 {line!r}")
                if not found:
                    frame.append(line)
                for name, amount, unit in found:
                    name = _SCHEDULE_HEADING.sub("", one_line(name))
                    amount_mg = float(amount) * (1000 if unit == "g" else 1)
                    rows.append(
                        {
                            "key": term_key(name),
                            "aliases": [term_key(name)],
                            "name": name,
                            "amount": number(amount),
                            "unit": unit,
                            "amount_mg": number(round(amount_mg, 6)),
                            "page": number_,
                            "text": f"{name} {amount} {unit}",
                        }
                    )
    _resolve_duplicate_keys(rows, problems)
    frame = _frame_lines(frame)
    return TableParse(rows, frame, problems, edition_date(frame))


PARSERS: dict[str, Callable[[bytes], TableParse]] = {
    "ncd_controlled_substances": parse_controlled_substances,
    "ncd_psychotropic_limits": parse_psychotropic_limits,
}


def parse_table(parser: str, raw: bytes) -> TableParse:
    """표 출처를 읽는다.

    PDF의 표 찾기가 느려서(10쪽에 약 3초) 같은 원문은 한 번만 읽고 복사본을 준다.
    """
    return copy.deepcopy(_parse_once(parser, raw))


@functools.lru_cache(maxsize=4)
def _parse_once(parser: str, raw: bytes) -> TableParse:
    return PARSERS[parser](raw)
