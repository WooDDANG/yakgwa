"""연구 에이전트의 읽기 전용 도구(#293). 네트워크와 LLM 키 없이 돈다.

- 기준 커밋은 임시 Git 저장소로 만든다(작업 트리·다른 커밋과 값이 다르게).
- 원문 스냅샷은 임시 스냅샷 저장소에, 웹은 httpx.MockTransport와 가짜 이름 풀이로 대신한다.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import httpx
import pytest
from jsonschema import Draft202012Validator

from checker.store import SnapshotStore, SourceState
from researcher.tools import (
    MAX_LINES,
    TOOLS,
    ResearchContext,
    call_tool,
    official_hosts,
    tool_specs,
)
from researcher.web import WebPolicy

AI = Path(__file__).resolve().parents[1]
REPO = AI.parent
CAPABILITIES = REPO / "contracts" / "capabilities" / "rule-types.json"


def _public_resolver(host: str) -> list[str]:
    return ["8.8.8.8"]


def _git(root: Path, *args: str) -> str:
    return subprocess.run(
        [
            "git",
            "-C",
            str(root),
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            *args,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def _write(root: Path, path: str, data) -> None:
    file = root / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _regulation(max_days: int) -> dict:
    return {
        "direction": "IMPORT",
        "effectiveFrom": "2026-12-06",
        "effectiveTo": None,
        "target": {"type": "MEDICATION_CLASS", "medicationClass": "OTHER"},
        "ruleType": "days_supply_limit",
        "parameters": {
            "maxDays": max_days,
            "doseSource": "CATALOG",
            "onExceed": "APPROVAL_REQUIRED",
        },
        "evidence": [{"sourceId": "mhlw-personal-import", "locator": "1. Drugs"}],
    }


@pytest.fixture
def repo(tmp_path) -> dict:
    """정책 원본이 든 임시 저장소: base(60일) → later(30일) 커밋, 작업 트리는 10일."""
    root = tmp_path / "repo"
    root.mkdir()
    _git(root, "init", "-q")
    (root / "contracts" / "capabilities").mkdir(parents=True)
    shutil.copy(CAPABILITIES, root / "contracts" / "capabilities" / "rule-types.json")
    _write(root, "data/policies/regulations/JP/jp-days.json", _regulation(60))
    _write(
        root,
        "data/policies/regulations/JP/jp-prohibited.json",
        {
            "direction": "IMPORT",
            "target": {"type": "INGREDIENTS", "ingredientGroup": "jp-prohibited"},
            "ruleType": "prohibited",
            "parameters": {},
            "evidence": [{"sourceId": "ncd-controlled-list", "locator": "S"}],
        },
    )
    _write(
        root,
        "data/policies/regulations/JP/jp-ephedrines.json",
        {
            "direction": "IMPORT",
            "target": {"type": "INGREDIENTS", "ingredients": ["ephedrine", "pseudoephedrine"]},
            "ruleType": "concentration_limit",
            "parameters": {"maximum": 10, "onExceed": "APPROVAL_REQUIRED"},
            "evidence": [{"sourceId": "ncd-controlled-list", "locator": "SRM"}],
        },
    )
    _write(
        root,
        "data/policies/ingredient-groups/jp-prohibited.json",
        {"ingredients": ["amfetamine", "metamfetamine"]},
    )
    _write(
        root,
        "data/policies/medications/197900575.json",
        {"productName": "합성 품목", "ingredients": [{"whoInn": "pseudoephedrine"}]},
    )
    _git(root, "add", "-A")
    _git(root, "commit", "-q", "-m", "base")
    base = _git(root, "rev-parse", "HEAD")
    _write(root, "data/policies/regulations/JP/jp-days.json", _regulation(30))
    _git(root, "commit", "-q", "-am", "later")
    later = _git(root, "rev-parse", "HEAD")
    _write(root, "data/policies/regulations/JP/jp-days.json", _regulation(10))  # 커밋하지 않음
    return {"root": root, "base": base, "later": later}


@pytest.fixture
def store(tmp_path) -> SnapshotStore:
    """원문 스냅샷 두 판씩: 본문 출처와 표 출처(통제 성분 목록)."""
    store = SnapshotStore(tmp_path / "snapshots")

    def save(source_id: str, raw: bytes, lines: list[str], at: str, rows=None) -> str:
        sha = hashlib.sha256(raw).hexdigest()
        state = SourceState(url="https://example", raw_sha256=sha, checked_at=at, changed_at=at)
        store.save_version(source_id, state, lines, raw, "html", rows)
        return sha

    old = ["1. Drugs", "Up to 2 months supply.", "Other text."]
    new = ["1. Drugs", "Up to 1 month supply.", "Other text."]
    store.old_sha = save("mhlw-personal-import-ja", b"<old>", old, "2026-01-01T00:00:00Z")
    store.new_sha = save("mhlw-personal-import-ja", b"<new>", new, "2026-02-01T00:00:00Z")

    def row(key, aliases, prohibited):
        return {
            "key": key,
            "aliases": aliases,
            "name": key.capitalize(),
            "categories": ["S"],
            "prohibited": prohibited,
            "text": f"{key} | S | {'✔' if prohibited else '-'}",
        }

    store.table_old = save(
        "ncd-controlled-list",
        b"%old-table",
        ["Controlled list"],
        "2026-01-01T00:00:00Z",
        [row("amfetamine", ["amfetamine", "amphetamine"], True)],
    )
    store.table_new = save(
        "ncd-controlled-list",
        b"%new-table",
        ["Controlled list"],
        "2026-02-01T00:00:00Z",
        [
            row("amfetamine", ["amfetamine", "amphetamine"], True),
            # 한 별명이 두 성분에 걸린 행: 추측하지 않고 후보로 돌려준다
            row("speed", ["speed", "amfetamine", "metamfetamine"], True),
        ],
    )
    return store


def _files(root: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(root)): p.read_bytes()
        for p in sorted(root.rglob("*"))
        if p.is_file() and ".git" not in p.relative_to(root).parts
    }


def _ok(result: dict) -> dict:
    assert result["ok"], result
    tool = TOOLS[result["tool"]]
    assert not list(Draft202012Validator(tool.output_schema).iter_errors(result["output"]))
    return result["output"]


def _error(result: dict) -> str:
    assert not result["ok"], result
    return result["error"]["code"]


@pytest.fixture
def ctx(repo, store) -> ResearchContext:
    return ResearchContext(
        repo["base"],
        repo_root=repo["root"],
        store=store,
        web=WebPolicy.of(official_hosts(), resolver=_public_resolver),
    )


# ---- 계약 -----------------------------------------------------------------


def test_every_tool_publishes_valid_input_and_output_schemas():
    specs = tool_specs()
    assert [s["name"] for s in specs] == list(TOOLS)
    assert {s["name"] for s in specs} >= {
        "get_regulatory_context",
        "get_document",
        "find_related_sources",
        "compare_snapshots",
        "search_policy_rules",
        "resolve_substance",
        "check_rule_support",
        "simulate_assessment",
        "fetch_official_document",
    }
    for tool in TOOLS.values():
        Draft202012Validator.check_schema(tool.input_schema)
        Draft202012Validator.check_schema(tool.output_schema)
        assert tool.description


def test_input_outside_the_contract_is_rejected_before_the_tool_runs(ctx):
    assert _error(call_tool(ctx, "search_policy_rules", {"baseCommit": "0" * 40})) == (
        "INVALID_INPUT"
    )
    assert _error(call_tool(ctx, "get_document", {"sourceId": "../../etc/passwd"})) == (
        "INVALID_INPUT"
    )
    assert _error(call_tool(ctx, "no_such_tool", {})) == "UNKNOWN_TOOL"


def test_context_requires_a_full_commit_sha(repo):
    with pytest.raises(ValueError):
        ResearchContext("main", repo_root=repo["root"])


# ---- 규제 지식 ------------------------------------------------------------


def test_regulatory_context_returns_areas_authorities_and_terms_with_review_flags(ctx):
    out = _ok(call_tool(ctx, "get_regulatory_context", {"jurisdiction": "JP"}))
    assert {a["area"] for a in out["regulatoryAreas"]} == {
        "CUSTOMS",
        "PHARMACEUTICAL",
        "CONTROLLED_SUBSTANCE",
    }
    assert {a["id"] for a in out["authorities"]} >= {"JP_MHLW", "JP_CUSTOMS"}
    term = next(t for t in out["terms"] if t["id"] == "psychotropics")
    assert term["labels"]["ja"] == "向精神薬" and term["evidence"]
    assert all("needsHumanReview" in t for t in out["terms"])

    narrowed = _ok(
        call_tool(ctx, "get_regulatory_context", {"jurisdiction": "JP", "area": "CUSTOMS"})
    )
    assert [a["area"] for a in narrowed["regulatoryAreas"]] == ["CUSTOMS"]
    assert all(t["area"] == "CUSTOMS" for t in narrowed["terms"])


def test_regulatory_context_only_reads_known_jurisdictions(ctx):
    assert _error(call_tool(ctx, "get_regulatory_context", {"jurisdiction": "KR"})) == (
        "UNKNOWN_JURISDICTION"
    )


def test_related_sources_follow_registry_relations_in_both_directions(ctx):
    out = _ok(call_tool(ctx, "find_related_sources", {"sourceId": "ncd-application"}))
    by_id = {c["id"]: c for c in out["candidates"]}
    assert by_id["ncd-psychotropics-list"]["relations"][0] == {
        "type": "CITES",
        "direction": "OUTGOING",
        "note": by_id["ncd-psychotropics-list"]["relations"][0]["note"],
    }
    incoming = _ok(call_tool(ctx, "find_related_sources", {"sourceId": "jp-narcotics-act"}))
    assert {"jp-narcotics-act-rules", "jp-narcotics-designation-order"} <= {
        c["id"] for c in incoming["candidates"]
    }
    assert all(r["direction"] == "INCOMING" for c in incoming["candidates"] for r in c["relations"])


def test_related_sources_outside_the_host_allowlist_are_excluded(repo, store):
    narrow = ResearchContext(
        repo["base"],
        repo_root=repo["root"],
        store=store,
        web=WebPolicy.of(["www.ncd.mhlw.go.jp"], resolver=_public_resolver),
    )
    out = _ok(call_tool(narrow, "find_related_sources", {"area": "CONTROLLED_SUBSTANCE"}))
    assert out["candidates"]
    assert all("www.ncd.mhlw.go.jp" in c["url"] for c in out["candidates"])
    assert "jp-narcotics-act" in {e["id"] for e in out["excluded"]}
    assert all(e["reason"] == "HOST_NOT_ALLOWED" for e in out["excluded"])


def test_related_sources_reject_unknown_ids(ctx):
    assert _error(call_tool(ctx, "find_related_sources", {"sourceId": "not-registered"})) == (
        "UNKNOWN_SOURCE"
    )
    assert _error(call_tool(ctx, "find_related_sources", {})) == "INVALID_INPUT"


# ---- 원문 스냅샷 ----------------------------------------------------------


def test_document_returns_latest_lines_with_hash_and_locator(ctx, store):
    out = _ok(call_tool(ctx, "get_document", {"sourceId": "mhlw-personal-import-ja"}))
    assert out["rawSha256"] == store.new_sha and out["latest"] is True
    assert out["lines"][1] == {"n": 2, "text": "Up to 1 month supply."}
    assert out["external"] is True

    old = _ok(
        call_tool(
            ctx,
            "get_document",
            {
                "sourceId": "mhlw-personal-import-ja",
                "rawSha256": store.old_sha,
                "locator": "line:2",
            },
        )
    )
    assert old["latest"] is False
    assert old["lines"] == [{"n": 2, "text": "Up to 2 months supply."}]


def test_document_finds_the_narrowest_locator_for_an_excerpt(ctx):
    out = _ok(
        call_tool(
            ctx, "get_document", {"sourceId": "mhlw-personal-import-ja", "excerpt": "1 month"}
        )
    )
    assert out["locator"] == "line:2"
    rows = _ok(
        call_tool(
            ctx,
            "get_document",
            {"sourceId": "ncd-controlled-list", "locator": "row:speed"},
        )
    )
    assert rows["rows"][0]["key"] == "speed"


def test_document_uses_the_be_source_id_as_is(ctx):
    out = _ok(call_tool(ctx, "get_document", {"sourceId": "ncd-controlled-list"}))
    assert out["sourceId"] == "ncd-controlled-list"
    # 영문 안내(BE의 mhlw-personal-import)도 점검기가 모은다(#334). 예전 점검기가 일문 안내를 같은
    # ID로 모았지만, 영문 안내로 받은 요청을 일문 안내의 원문 스냅샷으로 잇지 않는다.
    assert _error(call_tool(ctx, "get_document", {"sourceId": "mhlw-personal-import"})) == (
        "SNAPSHOT_NOT_FOUND"
    )


def test_document_errors_are_explicit(ctx, store):
    assert _error(
        call_tool(
            ctx, "get_document", {"sourceId": "mhlw-personal-import-ja", "rawSha256": "0" * 64}
        )
    ) == ("SNAPSHOT_NOT_FOUND")
    assert _error(
        call_tool(
            ctx, "get_document", {"sourceId": "mhlw-personal-import-ja", "locator": "line:99"}
        )
    ) == ("LOCATOR_NOT_FOUND")
    assert _error(
        call_tool(ctx, "get_document", {"sourceId": "mhlw-personal-import-ja", "excerpt": "없음"})
    ) == ("EXCERPT_NOT_FOUND")
    # 레지스트리에만 있고 점검 출처가 없는 출처
    assert _error(call_tool(ctx, "get_document", {"sourceId": "jp-customs-act"})) == (
        "UNKNOWN_SOURCE"
    )


def test_document_output_is_bounded(ctx, store):
    raw = b"<long>"
    lines = [f"line {i}" for i in range(MAX_LINES * 3)]
    state = SourceState(url="u", raw_sha256=hashlib.sha256(raw).hexdigest(), checked_at="t")
    store.save_version("ncd-application", state, lines, raw, "html")
    out = _ok(call_tool(ctx, "get_document", {"sourceId": "ncd-application"}))
    assert len(out["lines"]) == MAX_LINES and out["truncated"] is True
    page = _ok(
        call_tool(ctx, "get_document", {"sourceId": "ncd-application", "startLine": MAX_LINES * 3})
    )
    assert page["lines"] == [{"n": MAX_LINES * 3, "text": f"line {MAX_LINES * 3 - 1}"}]
    assert page["truncated"] is False


def test_compare_snapshots_is_deterministic(ctx, store):
    args = {"sourceId": "mhlw-personal-import-ja", "previousSha256": store.old_sha}
    first = _ok(call_tool(ctx, "compare_snapshots", args))
    assert first == _ok(call_tool(ctx, "compare_snapshots", args))
    assert first["currentSha256"] == store.new_sha and first["identical"] is False
    assert first["hunks"] == [
        {
            "op": "replace",
            "removed": ["Up to 2 months supply."],
            "added": ["Up to 1 month supply."],
            "context_before": ["1. Drugs"],
            "context_after": ["Other text."],
        }
    ]
    same = _ok(call_tool(ctx, "compare_snapshots", {**args, "currentSha256": store.old_sha}))
    assert same["identical"] is True and same["hunks"] == []


def test_compare_snapshots_reports_table_row_changes(ctx, store):
    out = _ok(
        call_tool(
            ctx,
            "compare_snapshots",
            {"sourceId": "ncd-controlled-list", "previousSha256": store.table_old},
        )
    )
    assert out["rowChanges"]["counts"]["added"] == 1
    assert out["rowChanges"]["items"]["added"][0]["key"] == "speed"


# ---- 기준 커밋의 현행 규정 ------------------------------------------------


def test_policy_search_reads_only_the_given_base_commit(repo, store):
    def max_days(commit: str) -> int:
        ctx = ResearchContext(commit, repo_root=repo["root"], store=store)
        out = _ok(call_tool(ctx, "search_policy_rules", {"regulationId": "jp-days"}))
        assert out["baseCommit"] == commit
        return out["rules"][0]["parameters"]["maxDays"]

    # 작업 트리(10일)와 다른 커밋(30일)이 아니라 지정한 기준 커밋의 값을 읽는다
    assert max_days(repo["base"]) == 60
    assert max_days(repo["later"]) == 30


def test_policy_search_expands_ingredient_groups_and_filters(ctx):
    out = _ok(call_tool(ctx, "search_policy_rules", {"ingredient": "Metamfetamine"}))
    assert [r["regulationId"] for r in out["rules"]] == ["jp-prohibited"]
    assert out["rules"][0]["ingredients"] == ["amfetamine", "metamfetamine"]
    typed = _ok(call_tool(ctx, "search_policy_rules", {"ruleType": "concentration_limit"}))
    assert [r["regulationId"] for r in typed["rules"]] == ["jp-ephedrines"]


def test_unknown_base_commit_is_an_error(repo, store):
    ctx = ResearchContext("f" * 40, repo_root=repo["root"], store=store)
    assert _error(call_tool(ctx, "search_policy_rules", {})) == "BASE_COMMIT_NOT_FOUND"


# ---- 성분명 해석 ----------------------------------------------------------


def test_substance_resolves_only_on_a_single_exact_match(ctx):
    out = _ok(call_tool(ctx, "resolve_substance", {"name": "Pseudoephedrine"}))
    assert out["status"] == "RESOLVED" and out["resolved"] == "pseudoephedrine"
    alias = _ok(call_tool(ctx, "resolve_substance", {"name": "Amphetamine"}))
    assert alias["status"] == "RESOLVED" and alias["resolved"] == "amfetamine"
    assert alias["candidates"][0]["matches"] == ["OFFICIAL_ALIAS"]


def test_ambiguous_substance_returns_candidates_without_guessing(ctx):
    shared = _ok(call_tool(ctx, "resolve_substance", {"name": "speed"}))
    assert shared["status"] == "AMBIGUOUS" and shared["resolved"] is None
    assert {c["inn"] for c in shared["candidates"]} == {"amfetamine", "metamfetamine"}

    # 염 이름 같은 부분 일치는 확정하지 않는다
    salt = _ok(call_tool(ctx, "resolve_substance", {"name": "Pseudoephedrine hydrochloride"}))
    assert salt["status"] == "AMBIGUOUS" and salt["resolved"] is None
    assert "pseudoephedrine" in {c["inn"] for c in salt["candidates"]}
    assert all(c["matches"] == ["PARTIAL"] for c in salt["candidates"])

    # "ephedrine"은 pseudoephedrine의 일부지만 정확히 맞는 INN이 있으면 그것이다
    exact = _ok(call_tool(ctx, "resolve_substance", {"name": "ephedrine"}))
    assert exact["resolved"] == "ephedrine"

    missing = _ok(call_tool(ctx, "resolve_substance", {"name": "zz"}))
    assert missing["status"] == "NOT_FOUND" and missing["candidates"] == []


# ---- 규칙 지원 여부 -------------------------------------------------------


def test_rule_support_follows_the_engine_capabilities(ctx):
    ok = _ok(
        call_tool(
            ctx,
            "check_rule_support",
            {
                "ruleType": "quantity_limit",
                "targetType": "INGREDIENTS",
                "parameters": {"maximum": 300, "unit": "mg", "onExceed": "APPROVAL_REQUIRED"},
                "requiredInputs": ["medication.quantity"],
            },
        )
    )
    assert ok["supported"] is True and ok["reasons"] == []

    bad = _ok(
        call_tool(
            ctx,
            "check_rule_support",
            {
                "ruleType": "quantity_limit",
                "parameters": {"maximum": 300},
                "requiredInputs": ["trip.entryDate"],
            },
        )
    )
    assert bad["supported"] is False
    assert any("parameters" in r for r in bad["reasons"])
    assert any("trip.entryDate" in r for r in bad["reasons"])

    unknown = _ok(call_tool(ctx, "check_rule_support", {"ruleType": "document_required"}))
    assert unknown["supported"] is False and unknown["capability"] is None
    assert "quantity_limit" in unknown["knownRuleTypes"]


# ---- 합성 입력 판정 비교 --------------------------------------------------

FIXTURE = {"id": "otc-60", "destination": "JP", "medications": [{"medicationId": "197900575"}]}


class FakeSimulator:
    def __init__(self):
        self.calls = []

    def simulate(self, files, fixtures):
        self.calls.append(files)
        days = json.loads(files["data/policies/regulations/JP/jp-days.json"])["parameters"]
        verdict = "APPROVAL_REQUIRED" if days["maxDays"] < 60 else "NO_RESTRICTION_FOUND"
        return [{"fixtureId": f["id"], "verdict": verdict} for f in fixtures]


def test_simulation_compares_base_and_candidate_in_memory(repo, store):
    simulator = FakeSimulator()
    ctx = ResearchContext(repo["base"], repo_root=repo["root"], store=store, simulator=simulator)
    before = _files(repo["root"])
    out = _ok(
        call_tool(
            ctx,
            "simulate_assessment",
            {
                "fixtures": [FIXTURE],
                "candidateFiles": [
                    {
                        "path": "data/policies/regulations/JP/jp-days.json",
                        "content": _regulation(30),
                    }
                ],
            },
        )
    )
    assert out["status"] == "COMPARED"
    assert out["results"] == [
        {
            "fixtureId": "otc-60",
            "base": {"fixtureId": "otc-60", "verdict": "NO_RESTRICTION_FOUND"},
            "candidate": {"fixtureId": "otc-60", "verdict": "APPROVAL_REQUIRED"},
            "changed": True,
        }
    ]
    assert _files(repo["root"]) == before  # 후보 규정은 저장소에 쓰지 않는다


def test_simulation_accepts_only_catalog_items_and_regulation_paths(ctx):
    foreign = {**FIXTURE, "medications": [{"medicationId": "999"}]}
    assert _error(call_tool(ctx, "simulate_assessment", {"fixtures": [foreign]})) == (
        "UNKNOWN_MEDICATION"
    )
    escape = {"path": "be/src/app.ts", "content": {}}
    assert _error(
        call_tool(ctx, "simulate_assessment", {"fixtures": [FIXTURE], "candidateFiles": [escape]})
    ) == ("INVALID_INPUT")
    personal = {**FIXTURE, "name": "홍길동"}
    assert _error(call_tool(ctx, "simulate_assessment", {"fixtures": [personal]})) == (
        "INVALID_INPUT"
    )


def test_simulation_without_a_runner_is_unavailable(ctx):
    out = _ok(call_tool(ctx, "simulate_assessment", {"fixtures": [FIXTURE]}))
    assert out["status"] == "UNAVAILABLE" and out["results"] == []


# ---- 웹 조회 --------------------------------------------------------------

ALLOWED = "https://www.ncd.mhlw.go.jp/en/application2.html"


def _web_ctx(repo, store, handler, resolver=_public_resolver, **policy) -> ResearchContext:
    return ResearchContext(
        repo["base"],
        repo_root=repo["root"],
        store=store,
        web=WebPolicy.of(official_hosts(), resolver=resolver, **policy),
        http_client=httpx.Client(transport=httpx.MockTransport(handler)),
    )


def _page(request: httpx.Request) -> httpx.Response:
    html = (
        b"<html><body><h1>Psychotropics</h1><script>x()</script><p>Bring a copy.</p></body></html>"
    )
    return httpx.Response(200, headers={"Content-Type": "text/html"}, content=html)


def test_fetch_returns_text_of_an_allowlisted_https_document(repo, store):
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return _page(request)

    ctx = _web_ctx(repo, store, handler)
    out = _ok(call_tool(ctx, "fetch_official_document", {"url": ALLOWED}))
    assert [line["text"] for line in out["lines"]] == ["Psychotropics", "Bring a copy."]
    assert out["registeredSourceIds"] == ["ncd-application"]
    assert out["external"] is True and seen == [ALLOWED]


def test_fetch_marks_unregistered_documents_on_allowed_hosts(repo, store):
    ctx = _web_ctx(repo, store, _page)
    out = _ok(call_tool(ctx, "fetch_official_document", {"url": "https://www.ncd.mhlw.go.jp/new"}))
    assert out["registeredSourceIds"] == []


@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("https://evil.example.com/x", "HOST_NOT_ALLOWED"),
        ("https://sub.www.ncd.mhlw.go.jp/x", "HOST_NOT_ALLOWED"),
        ("http://www.ncd.mhlw.go.jp/en/application2.html", "NOT_HTTPS"),
        ("https://www.ncd.mhlw.go.jp:8443/x", "HOST_NOT_ALLOWED"),
        ("https://127.0.0.1/x", "PRIVATE_ADDRESS"),
        ("https://[::1]/x", "PRIVATE_ADDRESS"),
        ("file:///etc/passwd", "NOT_HTTPS"),
    ],
)
def test_fetch_blocks_urls_outside_the_policy_without_a_request(repo, store, url, code):
    def handler(request):  # 요청이 나가면 실패
        raise AssertionError(f"요청이 나갔다: {request.url}")

    ctx = _web_ctx(repo, store, handler)
    assert _error(call_tool(ctx, "fetch_official_document", {"url": url})) == code


@pytest.mark.parametrize(
    "address", ["10.0.0.5", "192.168.1.1", "169.254.169.254", "::1", "fc00::1"]
)
def test_fetch_blocks_allowlisted_hosts_that_resolve_to_private_addresses(repo, store, address):
    def handler(request):
        raise AssertionError("요청이 나갔다")

    ctx = _web_ctx(repo, store, handler, resolver=lambda host: ["8.8.8.8", address])
    assert _error(call_tool(ctx, "fetch_official_document", {"url": ALLOWED})) == (
        "PRIVATE_ADDRESS"
    )


def test_fetch_follows_only_allowed_redirects(repo, store):
    def handler(request):
        if request.url.path == "/start":
            return httpx.Response(302, headers={"Location": "/en/application2.html"})
        if request.url.path == "/away":
            return httpx.Response(302, headers={"Location": "https://evil.example.com/"})
        if request.url.path == "/downgrade":
            return httpx.Response(301, headers={"Location": "http://www.ncd.mhlw.go.jp/x"})
        return _page(request)

    ctx = _web_ctx(repo, store, handler)
    out = _ok(
        call_tool(ctx, "fetch_official_document", {"url": "https://www.ncd.mhlw.go.jp/start"})
    )
    assert out["finalUrl"] == ALLOWED and out["redirects"] == [ALLOWED]
    for path in ("/away", "/downgrade"):
        result = call_tool(
            ctx, "fetch_official_document", {"url": f"https://www.ncd.mhlw.go.jp{path}"}
        )
        assert _error(result) == "REDIRECT_NOT_ALLOWED"


def test_fetch_blocks_redirects_to_private_addresses(repo, store):
    def resolver(host):
        return ["10.0.0.1"] if host == "www.mhlw.go.jp" else ["8.8.8.8"]

    def handler(request):
        return httpx.Response(302, headers={"Location": "https://www.mhlw.go.jp/x"})

    ctx = _web_ctx(repo, store, handler, resolver=resolver)
    assert _error(call_tool(ctx, "fetch_official_document", {"url": ALLOWED})) == (
        "REDIRECT_NOT_ALLOWED"
    )


def test_fetch_limits_redirect_count_and_size(repo, store):
    def loop(request):
        return httpx.Response(302, headers={"Location": ALLOWED})

    ctx = _web_ctx(repo, store, loop)
    assert _error(call_tool(ctx, "fetch_official_document", {"url": ALLOWED})) == (
        "TOO_MANY_REDIRECTS"
    )

    def big(request):
        return httpx.Response(200, content=b"x" * 2048)

    ctx = _web_ctx(repo, store, big, max_bytes=1024)
    assert _error(call_tool(ctx, "fetch_official_document", {"url": ALLOWED})) == "TOO_LARGE"


def test_default_allowlist_is_the_existing_official_source_hosts():
    hosts = official_hosts()
    assert {"www.mhlw.go.jp", "www.ncd.mhlw.go.jp", "laws.e-gov.go.jp"} <= hosts
    assert all(host.endswith(".go.jp") for host in hosts)


# ---- 읽기 전용 ------------------------------------------------------------


def test_tools_never_write_to_the_repository_or_snapshot_store(repo, store):
    ctx = ResearchContext(
        repo["base"],
        repo_root=repo["root"],
        store=store,
        simulator=FakeSimulator(),
        web=WebPolicy.of(official_hosts(), resolver=_public_resolver),
        http_client=httpx.Client(transport=httpx.MockTransport(_page)),
    )
    repo_before, store_before = _files(repo["root"]), _files(store.root)
    head = _git(repo["root"], "rev-parse", "HEAD")
    calls = [
        ("get_regulatory_context", {"jurisdiction": "JP"}),
        ("get_document", {"sourceId": "mhlw-personal-import-ja"}),
        ("find_related_sources", {"area": "PHARMACEUTICAL"}),
        (
            "compare_snapshots",
            {"sourceId": "mhlw-personal-import-ja", "previousSha256": store.old_sha},
        ),
        ("search_policy_rules", {}),
        ("resolve_substance", {"name": "speed"}),
        ("check_rule_support", {"ruleType": "prohibited"}),
        ("simulate_assessment", {"fixtures": [FIXTURE]}),
        ("fetch_official_document", {"url": ALLOWED}),
    ]
    assert {name for name, _ in calls} == set(TOOLS)
    for name, args in calls:
        _ok(call_tool(ctx, name, args))
    assert _files(repo["root"]) == repo_before
    assert _files(store.root) == store_before
    assert _git(repo["root"], "rev-parse", "HEAD") == head
