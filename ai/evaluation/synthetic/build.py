"""사례(cases.toml)의 바꾼 글로 새 판(pages/<사례 ID>.html)을 다시 만들고 재생 목록에 올린다.

    uv run python -m evaluation.synthetic.build        # ai/에서 실행

사례마다 기준 판 HTML에서 바꿀 글이 정확히 한 번 나오는지 확인한다. 점검기와 같은 방식으로 본문을
뽑아 바뀐 줄 수를 보인다(잡음 사례는 0일 수 있다). 전체 앱으로 돌릴 때(run.py) 쓰도록 보관본 재생
목록(checker/replay_cases.toml)에 없는 사례를 덧붙이는데, 이 목록의 변경은 커밋하지 않는다.
"""

from __future__ import annotations

import difflib
import sys
import tomllib
from pathlib import Path

from checker.extract import html_blocks

AI = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
PAGES = HERE / "pages"
REPLAY = AI / "checker" / "replay_cases.toml"
SELECTORS = {
    "mhlw-personal-import": ["main#content"],
    "mhlw-personal-import-ja": ["main#content"],
    "ncd-application": ["section.Contents", "div#main", "div.main"],
}


def load_cases() -> list[dict]:
    return tomllib.loads((HERE / "cases.toml").read_text(encoding="utf-8"))["case"]


def decode(raw: bytes) -> tuple[str, str]:
    for encoding in ("utf-8", "cp932"):
        try:
            return raw.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    raise ValueError("알 수 없는 인코딩")


def lines(raw: bytes, source: str) -> list[str]:
    return [" ".join(b.split()) for b in (html_blocks(raw, SELECTORS[source]) or [])]


def build(case: dict) -> tuple[Path, int]:
    base = (AI / case["page"]).read_bytes()
    text, encoding = decode(base)
    for find, replace in case["edits"]:
        count = text.count(find)
        if count != 1:
            raise ValueError(f"{case['id']}: 바꿀 글이 {count}번 나온다: {find!r}")
        text = text.replace(find, replace)
    new = text.encode(encoding)
    PAGES.mkdir(exist_ok=True)
    out = PAGES / f"{case['id']}.html"
    out.write_bytes(new)
    before, after = lines(base, case["source"]), lines(new, case["source"])
    changed = sum(1 for op in difflib.ndiff(before, after) if op[:1] in "+-")
    return out, changed


def register(cases: list[dict]) -> int:
    known = tomllib.loads(REPLAY.read_text(encoding="utf-8")).get("case", [])
    ids = {c["id"] for c in known}
    added = []
    for case in cases:
        if case["id"] in ids:
            continue
        after = (PAGES / f"{case['id']}.html").relative_to(AI).as_posix()
        added.append(
            "\n[[case]]\n"
            f'id = "{case["id"]}"\n'
            f'source = "{case["source"]}"\n'
            f'before = "{case["page"]}"\n'
            f'after = "{after}"\n'
            f'note = "가상 변경({case["kind"]}): 평가용으로 바꾼 새 판(실제 개정이 아니다)"\n'
        )
    if added:
        with REPLAY.open("a", encoding="utf-8") as fh:
            fh.write("".join(added))
    return len(added)


def main() -> int:
    cases = load_cases()
    for case in cases:
        out, changed = build(case)
        print(
            f"{case['id']:36s} {case['kind']:12s} expect {case['expect']:9s} 바뀐 본문 줄 {changed}"
        )
    print(f"재생 목록에 {register(cases)}건 추가 (전체 사례 {len(cases)}건)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
