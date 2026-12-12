"""영문 개인 수입 안내(BE 출처 ID `mhlw-personal-import`)를 점검기가 모은다(#334).

며칠분 규정(`data/policies/regulations/JP/jp-days-supply-*.json`)은 영문 안내를 근거로 쓴다.
영문 안내의 기준 값이 바뀌면 며칠분 규정과 비교해 Delta v2를 만들고, 레이아웃만 바뀌면 변경 없음으로
끝난다.

네트워크·LLM 키 없이 돈다(유지보수 실행 시험대는 test_official_sources와 같다).
- mhlw_en_2026-03-17.html: 인터넷 아카이브(Wayback Machine) 보관본 원문(20260317233537)
- mhlw_en_2026-12-07.html: 2026-12-07에 내려받은 원문. 2026-08-03 보관본과 같다. 2026-03-17 판과
  본문 글은 같고 HTML과 내려받기 링크의 파일 크기 표시(예: "(57KB)" → "[116KB]")만 다르다.
- mhlw_en_hypothetical_other-1-month.html: 2026-12-07 원문에서 "Other Drugs, Quasi drugs : Up to
  2 month supply"의 2를 1로만 바꾼 가상 판이다. 실제 개정이 아니다.
모델은 정해 둔 답을 주는 가짜 모델(응답 캐시 포함)이다.
"""

from pathlib import Path
from urllib.parse import urlparse

import pytest
from test_api import HEADERS
from test_contracts import errors
from test_delta_apply import repo as repo  # noqa: F401 - pytest fixture
from test_official_sources import (
    Site,
    check_result,
    client_for,
    messages,
    start,
    untouched,
)
from test_official_sources import no_backoff as no_backoff  # noqa: F401 - pytest fixture
from test_official_sources import snapshots as snapshots  # noqa: F401 - pytest fixture
from test_triage import fake_model, item

from checker.config import load_sources
from checker.pipeline import Outcome
from checker.policy_source import load_policy_source
from checker.rules import RuleSet
from checker.source_directory import default_directory
from checker.triage import triage
from core.delta_v2 import deltas_from_check_result
from core.target import repo_snapshot
from patcher import official
from researcher.tools import ResearchContext, official_hosts

REPO = Path(__file__).resolve().parents[2]
EN_GUIDE = "mhlw-personal-import"
OTHER_DRUGS = "◆ Other Drugs, Quasi drugs : Up to 1 month supply"
POLICY_RULES = RuleSet(rules=load_policy_source(REPO / "data" / "policies").rules)


def test_layout_only_change_of_the_english_guide_ends_with_no_change(
    tmp_path, repo, snapshots, page
):
    root, _ = repo
    site = Site(page)
    site.serve(EN_GUIDE, "mhlw_en_2026-03-17", "mhlw_en_2026-12-07")
    llm, asked = fake_model(tmp_path, {})
    client = client_for(tmp_path, root, snapshots, site, llm)

    first = start(client, EN_GUIDE)  # 처음 점검: 기준 스냅샷만 저장한다
    assert (first["status"], first["result"]) == ("DONE", "NO_CHANGE")
    run = start(client, EN_GUIDE)
    assert errors("maintenance-run", run) == []
    assert (run["status"], run["result"], run["approvable"]) == ("DONE", "NO_CHANGE", False)
    assert run["delta_results"] == []
    assert any("레이아웃만 바뀜" in m for m in messages(run))
    report = check_result(tmp_path, run)
    assert (report["noise_ignored"], report["changes"], report["needs_review"]) == (1, [], [])
    # 본문 글이 같아 모델을 부르지 않았고, 정책 파일도 건드리지 않았다
    assert asked == [] and untouched(root)


def test_value_change_of_the_english_guide_becomes_a_delta_of_the_days_supply_rule(
    tmp_path, repo, snapshots, page
):
    root, base = repo
    site = Site(page)
    site.serve(EN_GUIDE, "mhlw_en_2026-12-07", "mhlw_en_hypothetical_other-1-month")
    answer = item(
        1,
        "VALUE_CHANGED",
        OTHER_DRUGS,
        "days_supply_limit",
        applies_to="other drugs and quasi drugs",
        old="2",
        new="1",
        unit="months",
    )
    llm, asked = fake_model(tmp_path, {EN_GUIDE: [answer]})
    client = client_for(tmp_path, root, snapshots, site, llm)

    start(client, EN_GUIDE)
    run = start(client, EN_GUIDE)
    assert errors("maintenance-run", run) == []
    assert asked[0] == EN_GUIDE  # 분류 호출. 그 뒤의 호출은 출처 점검 번역이다
    # 영문 안내를 근거로 한 며칠분 규정 중 이전 값(2개월 = 60일)이 같은 규정 하나와 비교했다
    report = check_result(tmp_path, run)
    assert errors("check-result", report) == []
    [change] = report["changes"]
    assert (change["op"], change["rule_id"], change["field"]) == (
        "UPDATE",
        "jp-days-supply-other:*",
        "value",
    )
    assert (change["old"], change["new"], change["effect"]) == (60, 30, "stricter")
    assert change["source_id"] == EN_GUIDE and report["needs_review"] == []

    # Delta v2로 이어지고 미검증 수정안이 된다. 며칠분 규정은
    # 목적지 분류 대상이라 성분 `*` 행의 변경이 곧 규정 전체의 변경이므로 미해결 질문이 없다
    items = {i["id"]: i for i in run["delta_results"]}
    assert list(items) == ["UPDATE-jp-days-supply-other"]
    item_ = items["UPDATE-jp-days-supply-other"]
    assert (item_["target_rule_id"], item_["status"]) == ("jp-days-supply-other", "UNVALIDATED")
    assert (run["result"], run["approvable"]) == ("UNVALIDATED", False)
    proposal = client.get(f"/runs/{run['run_id']}/proposal", headers=HEADERS).json()
    assert errors("change-proposal", proposal) == []
    assert list(proposal["files"]) == ["data/policies/regulations/JP/jp-days-supply-other.json"]
    conversion = deltas_from_check_result(
        report, base=repo_snapshot(root, base), store=snapshots, base_commit=base
    )
    assert conversion.escalations == []
    [delta] = conversion.deltas
    assert conversion.admissions[delta["id"]].errors == []
    assert delta["proposedChanges"] == [{"path": "/parameters/maxDays", "before": 60, "after": 30}]
    assert delta["regulatoryArea"] == "PHARMACEUTICAL"
    assert delta["unresolvedQuestions"] == []
    assert conversion.admissions[delta["id"]].approvable
    assert delta["beforeRuleRef"] == "data/policies/regulations/JP/jp-days-supply-other.json"
    [evidence] = delta["evidence"]
    assert (evidence["sourceId"], evidence["excerpt"]) == (EN_GUIDE, OTHER_DRUGS)
    assert evidence["snapshotSha256"] == snapshots.load(EN_GUIDE)[0].raw_sha256
    assert untouched(root)


def _triage_line(tmp_path, sources, removed, added, answer, source=EN_GUIDE):
    hunk = {
        "op": "replace",
        "removed": [removed],
        "added": [added],
        "context_before": [],
        "context_after": [],
    }
    outcome = Outcome(source, sources[source].url, "changed", lines=[], hunks=[hunk])
    model, _ = fake_model(tmp_path, {source: [answer]})
    return triage([outcome], None, POLICY_RULES, sources, model, "2026-12-07T00:00:00Z")


def test_a_value_shared_by_several_rules_updates_each_of_them(tmp_path, sources):
    """처방약 기준(1개월)은 처방약 규정과, 같은 문장을 근거로 한 분류 미검토 규정이 함께 쓴다."""
    removed = "◆ Poison, Deadly poison, Prescription drug : Up to 1 month supply"
    added = removed.replace("1 month", "2 month")
    answer = item(1, "VALUE_CHANGED", added, "days_supply_limit", old="1", new="2", unit="months")
    result = _triage_line(tmp_path, sources, removed, added, answer)
    assert [(c["rule_id"], c["old"], c["new"], c["effect"]) for c in result.changes] == [
        ("jp-days-supply-prescription:*", 30, 60, "looser"),
        ("jp-days-supply-unreviewed:*", 30, 60, "looser"),
    ]
    assert result.needs_review == []


def test_a_previous_value_no_rule_has_goes_to_people(tmp_path, sources):
    removed = "◆ Other Drugs, Quasi drugs : Up to 3 month supply"
    added = removed.replace("3 month", "4 month")
    answer = item(1, "VALUE_CHANGED", added, "days_supply_limit", old="3", new="4", unit="months")
    result = _triage_line(tmp_path, sources, removed, added, answer)
    assert result.changes == []
    assert [r["reason"] for r in result.needs_review] == ["LLM_RULE_CHANGE"]


def test_a_line_no_rule_cites_goes_to_people_even_if_its_value_matches(tmp_path, sources):
    """주사제 줄(1개월분)은 어느 규정도 근거로 들지 않는다. 값(30일)만 같은 처방약·미검토 규정에
    붙이지 않는다(가상 변경 평가에서 주사제 1개월→2주 줄이 두 규정의 30→14일 수정이 됐다)."""
    removed = "◆ Injectable drug and Syringe for the drug: Up to 1 month supply"
    variants = [
        (removed.replace("1 month", "2 month"), "1", "2", "months"),
        (removed.replace("1 month", "2 weeks"), "30", "14", "days"),
    ]
    for n, (added, old, new, unit) in enumerate(variants):
        answer = item(1, "VALUE_CHANGED", added, "days_supply_limit", old=old, new=new, unit=unit)
        result = _triage_line(tmp_path / str(n), sources, removed, added, answer)
        assert result.changes == []
        assert [r["reason"] for r in result.needs_review] == ["LLM_RULE_CHANGE"]


def test_a_group_rule_whose_cited_line_changed_is_changed_as_a_whole(tmp_path, sources):
    """마약단속부 안내의 향정신성 의약품 1개월 줄은 성분군 규정 jp-psychotropic-one-month의 근거다.

    성분이 정해지지 않은 값 변경이라도 그 줄을 근거로 든 성분군 규정 하나를 통째로 바꾼다
    (가상 변경 평가에서 모델이 3번 모두 맞게 30→14 days로 답했지만 사람에게 갔다).
    """
    removed = (
        "*1. If you import the psychotropics more than 1 month supply, "
        "please contact the following E-mail adress."
    )
    added = removed.replace("1 month", "2 weeks")
    answer = item(
        1,
        "VALUE_CHANGED",
        added,
        "days_supply_limit",
        applies_to="psychotropics",
        old="30",
        new="14",
        unit="days",
    )
    result = _triage_line(tmp_path, sources, removed, added, answer, source="ncd-application")
    assert [(c["rule_id"], c["old"], c["new"], c["effect"]) for c in result.changes] == [
        ("jp-psychotropic-one-month:*", 30, 14, "stricter")
    ]
    assert result.needs_review == []
    # 같은 값이라도 근거 줄이 아닌 줄의 변경은 성분군 규정에 붙지 않는다
    other = "*2. If you import the stimulants more than 1 month supply, contact us."
    answer = item(
        1,
        "VALUE_CHANGED",
        other.replace("1 month", "2 weeks"),
        "days_supply_limit",
        old="30",
        new="14",
        unit="days",
    )
    result = _triage_line(
        tmp_path / "other",
        sources,
        other,
        other.replace("1 month", "2 weeks"),
        answer,
        source="ncd-application",
    )
    assert result.changes == []
    assert [r["reason"] for r in result.needs_review] == ["LLM_RULE_CHANGE"]


def test_a_value_change_between_units_is_matched_in_days(tmp_path, sources):
    """단위가 하나뿐이던 답 형식에서는 "1 month → 2 weeks"가 "1 → 2 weeks"로 와 사람에게 갔다."""
    removed = (
        "*1. If you import the psychotropics more than 1 month supply, "
        "please contact the following E-mail adress."
    )
    added = removed.replace("1 month", "2 weeks")
    fields = {"applies_to": "psychotropics", "old": "1", "new": "2", "units": ("month", "weeks")}
    answer = item(1, "VALUE_CHANGED", added, "days_supply_limit", **fields)
    result = _triage_line(tmp_path, sources, removed, added, answer, source="ncd-application")
    assert [(c["rule_id"], c["old"], c["new"]) for c in result.changes] == [
        ("jp-psychotropic-one-month:*", 30, 14)
    ]
    assert result.needs_review == []


@pytest.mark.parametrize(
    ("source", "removed", "added"),
    [
        (
            EN_GUIDE,
            "◆ Other Drugs, Quasi drugs : Up to 2 month supply",
            "◆ Other Drugs, Quasi drugs : Up to 60 days supply",
        ),
        # 어느 규정도 근거로 들지 않는 일본어 페이지도 같다
        (
            "mhlw-personal-import-ja",
            "医薬品・医薬部外品：用法用量からみて2か月分以内",
            "医薬品・医薬部外品：用法用量からみて60日分以内",
        ),
    ],
)
def test_a_value_change_to_the_same_period_is_only_a_rewording(
    tmp_path, sources, source, removed, added
):
    """모델이 "2 months → 60 days"를 값 변경이라 해도 같은 기간이면 바뀐 것이 없다."""
    answer = item(
        1,
        "VALUE_CHANGED",
        added,
        "days_supply_limit",
        applies_to="other drugs and quasi-drugs",
        old="2",
        new="60",
        units=("months", "days"),
    )
    result = _triage_line(tmp_path, sources, removed, added, answer, source=source)
    assert (result.changes, result.needs_review) == ([], [])
    assert [d["llm"]["kind"] for d in result.dismissed] == ["WORDING_ONLY"]


def test_the_same_period_in_other_units_is_not_a_number_change(tmp_path, sources):
    """ "2 month supply"를 "60 days supply"로 고쳐 쓴 줄은 숫자가 바뀐 것이 아니다."""
    removed = "◆ Other Drugs, Quasi drugs : Up to 2 month supply"
    for n, (added, reasons) in enumerate(
        [
            (removed.replace("2 month", "60 days"), []),
            (removed.replace("2 month", "3 month"), ["NUMBERS_CHANGED"]),
            (removed.replace("2 month", "61 days"), ["NUMBERS_CHANGED"]),
        ]
    ):
        answer = item(1, "WORDING_ONLY", added)
        result = _triage_line(tmp_path / str(n), sources, removed, added, answer)
        assert [r["reason"] for r in result.needs_review] == reasons
        assert result.changes == []


def test_research_and_maintenance_runs_accept_the_english_guide(snapshots):
    sources = load_sources()
    # 유지보수 실행의 source_ids
    assert [s.id for s in official.select_sources(default_directory(), [EN_GUIDE])] == [EN_GUIDE]
    # 연구 도구: 공식 host allowlist와 원문 스냅샷을 모으는 출처
    url = next(s.url for s in sources if s.id == EN_GUIDE)
    assert urlparse(url).hostname in official_hosts()
    ctx = ResearchContext("0" * 40, store=snapshots)
    assert ctx.checker_source(EN_GUIDE).url == url
