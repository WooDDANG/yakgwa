"""걸러진 구간(`llm_dismissed`)에서 확인용 표본을 고른다(#369).

모델이 '문구만 바뀜'·'규칙 아님'으로 넘긴 구간이 정말 넘겨도 되는지 사람이 가끔 확인하도록,
실행마다 일부를 `sample: true`로 표시한다. 표시만 할 뿐 사람 검토 항목(`needs_review`)과
실행 결과에는 영향을 주지 않는다. 분류 단계(`checker/triage.py`)와 떨어진 독립 모듈이다.

- 시드는 실행 ID다. 같은 실행 ID와 같은 항목이면 항목 순서와 관계없이 같은 표본이 나온다.
- 걸러진 구간이 표본 개수보다 적으면 모두 표본이다.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping

DEFAULT_SAMPLE_SIZE = 3
SAMPLE_SIZE_ENV = "AI_DISMISSED_SAMPLE_SIZE"


def sample_size_from(environ: Mapping[str, str]) -> int:
    """환경 변수 `AI_DISMISSED_SAMPLE_SIZE`(0 이상 정수)에서 표본 개수를 읽는다. 없으면 기본값."""
    raw = (environ.get(SAMPLE_SIZE_ENV) or "").strip()
    if not raw:
        return DEFAULT_SAMPLE_SIZE
    if not raw.isdigit():
        raise ValueError(f"{SAMPLE_SIZE_ENV}는 0 이상의 정수여야 한다: {raw!r}")
    return int(raw)


def _rank(seed: str, item: dict) -> str:
    body = json.dumps(item, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(f"{seed}\n{body}".encode()).hexdigest()


def mark_dismissed_samples(report: dict, seed: str, size: int) -> dict:
    """`report["llm_dismissed"]` 중 `size`개에 `sample: true`를 더해 같은 보고서를 돌려준다."""
    items = report.get("llm_dismissed") or []
    if size <= 0 or not items:
        return report
    # 시드와 항목 내용의 해시 순서로 고른다. 해시가 같은 항목은 원래 순서를 따른다.
    ranked = sorted(range(len(items)), key=lambda i: (_rank(seed, items[i]), i))
    for index in ranked[:size]:
        items[index]["sample"] = True
    return report
