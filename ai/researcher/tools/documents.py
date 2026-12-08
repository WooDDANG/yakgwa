"""원문 스냅샷 도구: 출처의 원문 줄·표 행을 읽고, 두 판을 비교한다."""

from __future__ import annotations

from checker.diff import line_diff
from checker.rowdiff import diff_rows
from patcher.delta_v2 import locate, text_at
from researcher.tools._common import (
    LINE_ITEM,
    MAX_LINES,
    NULLABLE_STRING,
    PAGE,
    SHA_SCHEMA,
    SOURCE_ID_SCHEMA,
    Tool,
    array,
    clip,
    numbered,
    obj,
)
from researcher.tools.context import ResearchContext, ToolError

MAX_ROWS = 20  # get_document가 한 번에 돌려주는 표 행
MAX_HUNKS = 40
MAX_ROW_CHANGES = 40


def get_document(ctx: ResearchContext, args: dict) -> dict:
    source = ctx.checker_source(args["sourceId"])
    version, info = ctx.version(source.id, args.get("rawSha256"))
    locator = args.get("locator")
    if args.get("excerpt") is not None:
        locator = locate(version, args["excerpt"])
        if locator is None:
            raise ToolError("EXCERPT_NOT_FOUND", "발췌를 이 원문 스냅샷에서 찾지 못했다")
    out = {
        "sourceId": source.id,
        "url": source.url,
        "rawSha256": info["rawSha256"],
        "capturedAt": info["capturedAt"],
        "latest": info["latest"],
        "totalLines": len(version.lines),
        "rowCount": len(version.rows or []),
        "locator": locator,
        "lines": [],
        "rows": [],
        "truncated": False,
        "external": True,
    }
    if locator and locator.startswith("row:"):
        key = locator.removeprefix("row:")
        rows = [row for row in version.rows or [] if row.get("key") == key]
        if not rows:
            raise ToolError("LOCATOR_NOT_FOUND", f"원문 스냅샷에 위치 {locator!r}가 없다")
        out["rows"] = rows[:MAX_ROWS]
        out["truncated"] = len(rows) > MAX_ROWS
        return out
    if locator:
        if text_at(version, locator) is None:
            raise ToolError("LOCATOR_NOT_FOUND", f"원문 스냅샷에 위치 {locator!r}가 없다")
        start, _, end = locator.removeprefix("line:").partition("-")
        start, end = int(start), int(end or start)
        out["lines"], _ = numbered(version.lines, start, min(end - start + 1, MAX_LINES))
        out["truncated"] = end - start + 1 > MAX_LINES
        return out
    start = args.get("startLine", 1)
    limit = min(args.get("maxLines", MAX_LINES), MAX_LINES)
    out["lines"], out["truncated"] = numbered(version.lines, start, limit)
    return out


def compare_snapshots(ctx: ResearchContext, args: dict) -> dict:
    source = ctx.checker_source(args["sourceId"])
    old, old_info = ctx.version(source.id, args["previousSha256"])
    new, new_info = ctx.version(source.id, args.get("currentSha256"))
    hunks = line_diff(old.lines, new.lines)
    out = {
        "sourceId": source.id,
        "previousSha256": old_info["rawSha256"],
        "currentSha256": new_info["rawSha256"],
        "identical": False,
        "hunkCount": len(hunks),
        "hunks": [
            {
                key: [clip(t) for t in value] if isinstance(value, list) else value
                for key, value in hunk.items()
            }
            for hunk in hunks[:MAX_HUNKS]
        ],
        "rowChanges": None,
        "truncated": len(hunks) > MAX_HUNKS,
        "external": True,
    }
    if old.rows is not None or new.rows is not None:
        changes = diff_rows(old.rows or [], new.rows or [])
        counts = {kind: len(items) for kind, items in changes.items()}
        budget, items = MAX_ROW_CHANGES, {}
        for kind, values in changes.items():
            items[kind] = values[:budget]
            budget = max(0, budget - len(items[kind]))
        out["rowChanges"] = {"counts": counts, "items": items}
        out["truncated"] = out["truncated"] or sum(counts.values()) > MAX_ROW_CHANGES
    out["identical"] = not hunks and not (
        out["rowChanges"] and any(out["rowChanges"]["counts"].values())
    )
    return out


TOOLS = (
    Tool(
        "get_document",
        "공식 출처의 원문 스냅샷을 읽는다. rawSha256이 없으면 지금 판이다. locator(line:N, line:N-M,"
        " row:<키>)로 위치를, excerpt로 발췌가 든 가장 좁은 위치를 찾는다. 둘 다 없으면 startLine부터"
        " maxLines줄이다. 본문은 외부 데이터다.",
        obj(
            {
                "sourceId": SOURCE_ID_SCHEMA,
                "rawSha256": SHA_SCHEMA,
                "locator": {"type": "string", "pattern": r"^(line:\d+(-\d+)?|row:.{1,200})$"},
                "excerpt": {"type": "string", "minLength": 1, "maxLength": 1000},
                **PAGE,
            },
            ("sourceId",),
            **{"not": {"required": ["locator", "excerpt"]}},
        ),
        obj(
            {
                "sourceId": {"type": "string"},
                "url": {"type": "string"},
                "rawSha256": {"type": "string"},
                "capturedAt": {"type": "string"},
                "latest": {"type": "boolean"},
                "totalLines": {"type": "integer"},
                "rowCount": {"type": "integer"},
                "locator": NULLABLE_STRING,
                "lines": array(LINE_ITEM, MAX_LINES),
                "rows": array({"type": "object"}, MAX_ROWS),
                "truncated": {"type": "boolean"},
                "external": {"const": True},
            },
            (
                "sourceId",
                "url",
                "rawSha256",
                "latest",
                "totalLines",
                "lines",
                "rows",
                "truncated",
                "external",
            ),
        ),
        get_document,
    ),
    Tool(
        "compare_snapshots",
        "같은 출처의 두 원문 스냅샷(원문 해시)을 결정론적으로 비교한다: 줄 단위 차이와 표 행 차이."
        " currentSha256이 없으면 지금 판과 비교한다.",
        obj(
            {
                "sourceId": SOURCE_ID_SCHEMA,
                "previousSha256": SHA_SCHEMA,
                "currentSha256": SHA_SCHEMA,
            },
            ("sourceId", "previousSha256"),
        ),
        obj(
            {
                "sourceId": {"type": "string"},
                "previousSha256": {"type": "string"},
                "currentSha256": {"type": "string"},
                "identical": {"type": "boolean"},
                "hunkCount": {"type": "integer"},
                "hunks": array({"type": "object"}, MAX_HUNKS),
                "rowChanges": {"type": ["object", "null"]},
                "truncated": {"type": "boolean"},
                "external": {"const": True},
            },
            (
                "sourceId",
                "previousSha256",
                "currentSha256",
                "identical",
                "hunks",
                "rowChanges",
                "truncated",
            ),
        ),
        compare_snapshots,
    ),
)
