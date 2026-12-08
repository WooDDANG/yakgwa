"""성분 표기 표: 일본어·영어·한국어 성분 표기와 별칭을 WHO INN(영어 소문자)에 잇는다(#367).

표의 원본은 reference/regulation/international/ingredient-names.json이다. INN은 나라에 속하지
않는 국제 이름이고 표기는 여러 언어에 걸쳐 있어 나라별 폴더(jurisdictions/<나라>/)가 아니라
관할이 없는 국제 자료 자리에 둔다(#292의 구조).

적재가 실패하는 경우(조용히 넘기지 않고 이유를 모아 ValueError):
- 한 표기가 두 INN에 이어진다
- 표기에 언어나 근거 출처가 없다
- INN을 영어 표기로 싣지 않았다
정책 원본의 INN이 표에 없으면 missing()·require()가 이유와 함께 알려 준다.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

from checker.tables import term_key

DEFAULT_PATH = (
    Path(__file__).resolve().parents[2]
    / "reference"
    / "regulation"
    / "international"
    / "ingredient-names.json"
)
LANGUAGES = ("ja", "en", "ko")


@dataclass(frozen=True)
class Name:
    text: str
    language: str
    source_ids: tuple[str, ...]


@dataclass
class IngredientNames:
    by_inn: dict[str, list[Name]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self._by_key: dict[str, str] = {}
        for inn, names in self.by_inn.items():
            for name in names:
                self._by_key.setdefault(term_key(name.text), inn)

    @property
    def inns(self) -> list[str]:
        return list(self.by_inn)

    def names(self, inn: str) -> list[Name]:
        return self.by_inn.get(inn, [])

    def keys_of(self, inn: str) -> list[str]:
        """INN과 그 모든 표기의 대조용 키(표에 없는 INN은 INN 자신뿐이다)."""
        keys = [term_key(inn), *(term_key(name.text) for name in self.names(inn))]
        return list(dict.fromkeys(keys))

    def inn_of(self, text: str) -> str | None:
        """표기(어느 언어든)가 뜻하는 INN. 표에 없으면 None."""
        return self._by_key.get(term_key(text))

    def inns_of(self, texts: Iterable[str]) -> list[str]:
        return list(dict.fromkeys(i for i in map(self.inn_of, texts) if i))

    def missing(self, inns: Iterable[str]) -> list[str]:
        return sorted({inn for inn in inns if inn not in self.by_inn})

    def require(self, inns: Iterable[str]) -> None:
        missing = self.missing(inns)
        if missing:
            raise ValueError(
                "성분 표기 표에 없다(정책 원본이 쓰는 INN은 표가 모두 담아야 한다): "
                + ", ".join(f"{inn}는 표에 없다" for inn in missing)
            )


def load_ingredient_names(path: Path = DEFAULT_PATH) -> IngredientNames:
    if not path.is_file():
        raise ValueError(f"성분 표기 표가 없다: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    errors: list[str] = []
    by_inn: dict[str, list[Name]] = {}
    owners: dict[str, set[str]] = {}
    for item in data.get("ingredients", []):
        inn = item.get("inn", "")
        if inn in by_inn:
            errors.append(f"{inn}: INN이 두 번 나온다")
        names = []
        for raw in item.get("names", []):
            text, language = raw.get("text", ""), raw.get("language")
            sources = tuple(e.get("sourceId", "") for e in raw.get("evidence", []))
            if language not in LANGUAGES:
                errors.append(f"{inn} {text!r}: 언어가 없거나 알 수 없다({language!r})")
            if not sources or not all(sources):
                errors.append(f"{inn} {text!r}: 근거 출처가 없다")
            names.append(Name(text, language, sources))
            owners.setdefault(term_key(text), set()).add(inn)
        if not any(n.language == "en" and term_key(n.text) == term_key(inn) for n in names):
            errors.append(f"{inn}: INN 자신을 영어 표기로 싣지 않았다")
        by_inn[inn] = names
    for key, inns in sorted(owners.items()):
        if len(inns) > 1:
            errors.append(f"표기 {key!r}가 두 INN에 이어진다: {', '.join(sorted(inns))}")
    if not by_inn:
        errors.append("INN이 하나도 없다")
    if errors:
        raise ValueError("성분 표기 표 오류:\n" + "\n".join(errors))
    return IngredientNames(by_inn)


def policy_inns(policy_root: Path) -> list[str]:
    """정책 원본의 규정이 대상으로 하는 모든 성분 INN(성분이 아닌 대상은 뺀다)."""
    from checker.policy_source import load_policy_source

    rules = load_policy_source(policy_root).rules
    return sorted({r["ingredient_inn"] for r in rules if r["ingredient_inn"] != "*"})
