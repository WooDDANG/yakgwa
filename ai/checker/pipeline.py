"""점검 파이프라인: 수집 → 본문·표 추출 → 정규화 → 해시 비교 → 줄·행 단위 차이 → 보고서 항목.

analyze()는 입출력이 없는 순수 함수라서 보관본으로 바로 시험할 수 있다.
"""

from __future__ import annotations

import hashlib
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpx

from checker.config import Source
from checker.diff import line_diff, text_hash
from checker.extract import find_link, html_blocks, html_list_titles, pdf_blocks
from checker.fetch import FetchResult, fetch
from checker.normalize import normalize_blocks
from checker.rowdiff import diff_rows, rows_fingerprint
from checker.store import SnapshotStore, SourceState
from checker.tables import parse_table

# 본문 줄 수가 이 비율 아래로 줄면 화면 구조가 바뀌었을 수 있다고 알린다.
SHRINK_ALERT_RATIO = 0.5
# 표의 행이 이만큼 한꺼번에 사라지면 표를 잘못 읽은 것으로 보고 이번 판을 저장하지 않는다.
MASS_REMOVAL_MIN = 5
MASS_REMOVAL_RATIO = 0.2


@dataclass
class Outcome:
    source_id: str
    url: str  # 설정의 주소
    status: str  # baseline, unchanged, not_modified, noise_only, changed, error
    lines: list[str] | None = None
    hunks: list[dict] = field(default_factory=list)
    alerts: list[dict] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)
    fetched_url: str = ""  # 실제로 받은 주소(출처 페이지의 링크로 찾은 주소일 수 있다)
    rows: list[dict] | None = None  # 표 출처의 행(바뀌지 않았으면 저장된 행)
    row_changes: dict | None = None  # 이전 판과의 행 단위 차이
    edition: str | None = None  # 표에 적힌 판 날짜
    table_problems: list[str] = field(default_factory=list)
    attempts: int = 1  # 내려받기를 요청한 횟수(재시도했으면 2 이상)


def now_utc() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _alert(kind: str, source: Source, detail: str) -> dict:
    return {"type": kind, "source_id": source.id, "source_url": source.url, "detail": detail}


def _error(source: Source, kind: str, detail: str) -> Outcome:
    return Outcome(source.id, source.url, "error", alerts=[_alert(kind, source, detail)])


def analyze(
    source: Source,
    raw: bytes,
    previous_lines: list[str] | None,
    previous_raw_sha256: str = "",
    previous_rows: list[dict] | None = None,
) -> Outcome:
    """원문 하나를 이전 버전과 비교한다. 표 출처는 표 밖의 글을 줄로, 표를 행으로 비교한다."""
    parsed = None
    if source.table:
        try:
            parsed = parse_table(source.table, raw)
        except Exception as exc:  # noqa: BLE001 - 깨진 PDF도 알림으로 바꾼다
            return _error(source, "LAYOUT_CHANGED", f"표를 읽지 못함: {exc}")
        if not parsed.rows:
            return _error(source, "LAYOUT_CHANGED", "표의 행을 찾지 못함")
        blocks: list[str] | None = parsed.frame
    elif source.kind == "html":
        blocks = html_blocks(raw, source.selectors)
    else:
        blocks = pdf_blocks(raw)
    if blocks is None:
        return _error(source, "LAYOUT_CHANGED", f"본문 영역을 찾지 못함: {source.selectors}")

    lines, dropped = normalize_blocks(blocks, source.ignore, source.strip)
    outcome = Outcome(source.id, source.url, "baseline", lines=lines, dropped=dropped)
    if parsed is not None:
        outcome.rows, outcome.edition, outcome.table_problems = (
            parsed.rows,
            parsed.edition,
            parsed.problems,
        )
        if parsed.problems:
            more = f" 외 {len(parsed.problems) - 3}건" if len(parsed.problems) > 3 else ""
            detail = "표의 일부 칸을 읽지 못함: " + "; ".join(parsed.problems[:3]) + more
            outcome.alerts.append(_alert("LAYOUT_CHANGED", source, detail))
    if previous_lines is None or (parsed is not None and previous_rows is None):
        return outcome  # 처음 점검(또는 표 행이 없는 예전 스냅샷): 기준으로 저장

    if len(previous_lines) >= 20 and len(lines) < SHRINK_ALERT_RATIO * len(previous_lines):
        outcome.alerts.append(
            _alert(
                "LAYOUT_CHANGED", source, f"본문 줄 수 급감: {len(previous_lines)} → {len(lines)}"
            )
        )
    text_same = text_hash(lines) == text_hash(previous_lines)
    rows_same = parsed is None or rows_fingerprint(parsed.rows) == rows_fingerprint(previous_rows)
    if text_same and rows_same:
        raw_changed = bool(previous_raw_sha256) and previous_raw_sha256 != sha256(raw)
        outcome.status = "noise_only" if raw_changed else "unchanged"
        return outcome

    outcome.status = "changed"
    if not text_same:
        titles = line_titles(source, raw, lines) if blocks and source.kind == "html" else {}
        outcome.hunks = line_diff(previous_lines, lines, titles=titles)
    if not rows_same:
        changes = diff_rows(previous_rows, parsed.rows)
        removed = len(changes["removed"])
        if removed > max(MASS_REMOVAL_MIN, MASS_REMOVAL_RATIO * len(previous_rows)):
            return _error(
                source,
                "LAYOUT_CHANGED",
                f"표의 행 {removed}개가 한꺼번에 사라짐: "
                "표를 잘못 읽었을 수 있어 이번 판은 저장하지 않음",
            )
        outcome.row_changes = changes
    return outcome


def line_titles(source: Source, raw: bytes, lines: list[str]) -> dict[int, str]:
    """정규화한 본문 줄 번호 → 그 줄이 첫 줄인 목록 항목의 목록 제목.

    목록 항목을 문서 순서대로 본문 줄에 앞에서부터 맞춘다. 무시 규칙에 걸려 빠진 항목은 건너뛴다.
    """
    titles: dict[int, str] = {}
    position = 0
    for first, title in html_list_titles(raw, source.selectors):
        kept, _ = normalize_blocks([first], source.ignore, source.strip)
        if not kept:
            continue
        found = next((i for i in range(position, len(lines)) if lines[i] == kept[0]), None)
        if found is None:
            continue
        clean, _ = normalize_blocks([title], (), source.strip)
        if clean:
            titles[found] = clean[0]
        position = found + 1
    return titles


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_source(
    source: Source,
    client: httpx.Client,
    store: SnapshotStore,
    checked_at: str,
    url: str | None = None,
) -> Outcome:
    """출처 하나를 받아 비교하고 스냅샷을 갱신한다. url을 주면 설정 주소 대신 그 주소를 받는다."""
    url = url or source.url
    state, previous_lines = store.load(source.id)
    previous_rows = store.load_rows(source.id) if source.table else None
    # 주소가 바뀌었거나 표 출처인데 저장된 행이 없으면(예전 스냅샷) 조건부 요청 없이 새로 받는다.
    conditional = (
        state is not None and state.url == url and (not source.table or previous_rows is not None)
    )
    result: FetchResult = fetch(
        client,
        url,
        etag=state.etag if conditional else None,
        last_modified=state.last_modified if conditional else None,
    )
    if result.not_modified and state is not None:
        state.checked_at = checked_at
        store.save_check(source.id, state)
        return Outcome(
            source.id,
            source.url,
            "not_modified",
            fetched_url=url,
            rows=previous_rows,
            edition=state.edition,
            attempts=result.attempts,
        )
    if result.status in (404, 410):
        outcome = _error(source, "SOURCE_MISSING", f"HTTP {result.status}: {url}")
        outcome.fetched_url, outcome.attempts = url, result.attempts
        return outcome
    if not result.ok:
        outcome = _error(source, "FETCH_FAILED", result.error or f"HTTP {result.status}")
        outcome.fetched_url, outcome.attempts = url, result.attempts
        return outcome

    outcome = analyze(
        source, result.content, previous_lines, state.raw_sha256 if state else "", previous_rows
    )
    outcome.fetched_url, outcome.attempts = url, result.attempts
    if _moved(url, result.final_url):
        outcome.alerts.append(_alert("SOURCE_MOVED", source, f"→ {result.final_url}"))
    if outcome.lines is None:  # 본문이나 표를 못 읽었으면 이전 스냅샷을 그대로 둔다
        return outcome

    new_state = SourceState(
        url=url,
        final_url=result.final_url,
        etag=result.etag,
        last_modified=result.last_modified,
        raw_sha256=sha256(result.content),
        text_sha256=text_hash(outcome.lines),
        checked_at=checked_at,
        changed_at=checked_at
        if outcome.status in ("baseline", "changed")
        else (state.changed_at if state else checked_at),
        edition=outcome.edition,
    )
    ext = "pdf" if source.kind == "pdf" else "html"
    if outcome.status in ("baseline", "changed"):
        store.save_version(
            source.id, new_state, outcome.lines, result.content, ext, rows=outcome.rows
        )
    else:
        store.save_check(source.id, new_state)
    return outcome


def _moved(url: str, final_url: str) -> bool:
    if not final_url:
        return False
    a, b = urlsplit(url), urlsplit(final_url)
    return (a.netloc, a.path.rstrip("/")) != (b.netloc, b.path.rstrip("/"))


def discover_url(source: Source, store: SnapshotStore) -> tuple[str, list[dict]]:
    """출처 페이지(앞에서 점검한 HTML)의 링크로 이 출처의 현재 주소를 찾는다."""
    assert source.discover is not None
    page_state, _ = store.load(source.discover.page)
    raw = store.load_raw(source.discover.page, "html")
    if page_state is None or raw is None:
        detail = f"링크를 찾을 출처 페이지({source.discover.page})의 스냅샷이 없어 설정 주소로 점검"
        return source.url, [_alert("LAYOUT_CHANGED", source, detail)]
    found = find_link(raw, page_state.final_url or page_state.url, source.discover.link_text)
    if found is None:
        detail = f"출처 페이지({source.discover.page})에서 링크를 찾지 못해 설정 주소로 점검"
        return source.url, [_alert("LAYOUT_CHANGED", source, detail)]
    if _moved(source.url, found):
        record = f"data/policies/sources/{source.id}.json"
        detail = f"출처 페이지의 링크가 새 파일을 가리킨다 → {found} ({record}의 url 갱신 필요)"
        return found, [_alert("SOURCE_MOVED", source, detail)]
    return source.url, []


def run(
    sources: list[Source],
    client: httpx.Client,
    store: SnapshotStore,
    delay: float = 1.0,
    on_outcome: Callable[[Outcome], None] | None = None,
) -> tuple[str, list[Outcome]]:
    """모든 출처를 한 번씩 점검한다. 같은 사이트에 연달아 요청하지 않도록 잠시 쉰다.

    on_outcome은 출처 하나를 점검할 때마다 그 결과로 부른다(유지보수 실행의 단계 이벤트).
    """
    checked_at = now_utc()
    outcomes = []
    for index, source in enumerate(sources):
        if index:
            time.sleep(delay)
        url, alerts = discover_url(source, store) if source.discover else (source.url, [])
        outcome = check_source(source, client, store, checked_at, url=url)
        outcome.alerts[:0] = alerts
        outcomes.append(outcome)
        if on_outcome is not None:
            on_outcome(outcome)
    return checked_at, outcomes
