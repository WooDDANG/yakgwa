"""패치 에이전트: 경로 정하기, 데이터 패치, 정적 검사, 하네스의 재시도·보류, 승인(네트워크 없음).

모델은 가짜이고, 샌드박스는 가짜이거나(대부분) 실제 Docker 컨테이너다(이미지가 있을 때만).
"""

import json
import shutil

import pytest

from checker.llm import LlmAnswer, LlmUsage
from patcher.checks import check_code
from patcher.data_patch import apply_data
from patcher.delta import Delta, deltas_from_report, load_deltas
from patcher.evaluate import judge, summarize
from patcher.harness import Harness
from patcher.proposal import approve, check_proposal, write_proposal
from patcher.route import Route, route_all
from patcher.runner import DockerRunner, ValidationResult
from patcher.target import DEMO_TARGET, MANIFEST, REGISTRY, Target, render_registry
from patcher.truth import truth_for

SCENARIOS = DEMO_TARGET.parent / "patcher" / "scenarios"

HANDLER = """/** MEDICAL_CERTIFICATE_MAX_AGE: 진단서는 발행 후 정한 개월 수 이내여야 한다. */
import type { ConditionHandler } from "../types.ts";
import { addMonths, numberValue, outcome, unknown } from "./_util.ts";

export const handle: ConditionHandler = (rule, input) => {
  const months = numberValue(rule);
  if (months === null || rule.unit !== "months") {
    return unknown(rule, "규칙의 기간을 읽을 수 없음");
  }
  const certificate = input.documents?.find((d) => d.kind === "medical_certificate");
  if (certificate === undefined) {
    return outcome(rule, false, "진단서를 가져가지 않음");
  }
  if (certificate.issuedAt === undefined) {
    return unknown(rule, "진단서 발행일을 모름");
  }
  const expired = addMonths(certificate.issuedAt, months) < input.travelDate;
  return outcome(rule, expired, expired ? "진단서가 너무 오래됨" : "진단서가 유효함");
};
"""

TEST = """import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/medical_certificate_max_age.ts";
import { makeInput, makeRule } from "../_helpers.ts";

const rule = makeRule({ condition_type: "MEDICAL_CERTIFICATE_MAX_AGE", value: 3, unit: "months" });
const withCertificate = (issuedAt?: string) =>
  makeInput({ documents: [{ kind: "medical_certificate", issuedAt }] });

describe("MEDICAL_CERTIFICATE_MAX_AGE", () => {
  it("3개월이 지난 진단서는 걸린다", () => {
    expect(handle(rule, withCertificate("2026-08-01")).triggered).toBe(true);
  });
  it("3개월 안의 진단서는 걸리지 않는다", () => {
    expect(handle(rule, withCertificate("2026-11-01")).triggered).toBe(false);
  });
  it("정확히 3개월이면 걸리지 않는다", () => {
    expect(handle(rule, withCertificate("2026-09-20")).triggered).toBe(false);
  });
  it("발행일을 모르면 UNKNOWN", () => {
    expect(handle(rule, withCertificate()).verdict).toBe("UNKNOWN");
  });
});
"""


def answer(**overrides) -> dict:
    data = {
        "decision": "PATCH",
        "reason_ko": "진단서 유효 기간 조건",
        "condition_type": "MEDICAL_CERTIFICATE_MAX_AGE",
        "value_kind": "number",
        "units": ["months"],
        "rule_value": "3",
        "rule_unit": "months",
        "handler_ts": HANDLER,
        "test_ts": TEST,
    }
    return {**data, **overrides}


class FakeClient:
    """정해 둔 답을 차례로 돌려주는 모델."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.messages = []
        self.usage = LlmUsage()
        self.budgets = {}

    def complete_json(self, messages, name, schema, max_tokens=24_000):
        self.messages.append(messages)
        self.usage.requests += 1
        return LlmAnswer(self.answers.pop(0), "fake", "fake @ test", 10, 20)


class FakeRunner:
    """파일 내용으로 결과를 정하는 샌드박스: 'BROKEN'이 든 처리기는 시험이 실패한다."""

    def __init__(self, base_ok=True, verdicts=None):
        self.base_ok = base_ok
        self.verdicts = verdicts or {}  # 입력 id → 판정(정답 검사용)
        self.runs = 0
        self.seen = []

    def problem(self):
        return None

    def validate(self, files, format_paths, cases):
        self.runs += 1
        self.seen.append(sorted(files))
        broken = any(b"BROKEN" in content for content in files.values())
        ok = self.base_ok and not broken
        impact = [
            {
                "id": c["id"],
                "verdict": self.verdicts.get(c["id"], "NO_RESTRICTION_FOUND"),
                "rules": [],
            }
            for c in cases
        ]
        failures = [{"test": "조건 시험", "message": "expected true to be false"}] if broken else []
        result = ValidationResult(
            ok=ok,
            typecheck_ok=True,
            tests_total=30,
            tests_failed=len(failures),
            failures=failures,
            impact=impact,
        )
        return result, {path: files[path] for path in format_paths if path in files}


@pytest.fixture
def target(tmp_path):
    root = tmp_path / "target"
    shutil.copytree(DEMO_TARGET, root, ignore=shutil.ignore_patterns("node_modules"))
    return Target(root)


def scenario(name):
    return load_deltas(SCENARIOS / f"{name}.json")[1]


def policies_of(target):
    return {"jp": json.loads(target.read("data/policies/jp.json"))}


def test_scenarios_take_the_expected_routes(target):
    expected = {
        "S1": ["DATA"],
        "S2": ["DATA"],
        "S3": ["CODE"],  # 새 조건: 모델이 처리기를 쓴다
        "S3b": ["CODE"],  # 모델에게 가지만, 입력이 모자라 모델이 보류해야 한다
        "S4": ["ESCALATE"],
        "S6": ["ESCALATE", "ESCALATE"],
        "S7": ["NONE"],
    }
    for name, kinds in expected.items():
        deltas = scenario(name)
        routes = route_all(deltas, target.conditions(), policies_of(target))
        assert [routes[d.id].kind for d in deltas] == kinds, name


def test_report_entries_become_deltas_and_risky_ones_go_to_people(target):
    report = {
        "changes": [
            {"op": "REMOVE", "rule_id": "JP-IMPORT-cannabis-prohibited", "reason": "행이 사라짐"},
            {
                "op": "UPDATE",
                "rule_id": "JP-IMPORT-zolpidem-amount",
                "field": "value",
                "old": 300,
                "new": "600",
                "effect": "looser",
                "source_id": "ncd-controlled-substances-list",
                "checks": {"quote_found": True},
            },
        ],
        "needs_review": [
            {
                "reason": "LLM_RULE_CHANGE",
                "source_id": "ncd-application-en",
                "llm": {
                    "kind": "NEW_RULE",
                    "condition_type": "DOCUMENT_REQUIRED",
                    "ingredient": "",
                    "applies_to": "medical certificate",
                    "new_value": "3",
                    "unit": "months",
                    "effective_from": "",
                    "quote": "within 3 months",
                    "summary_ko": "진단서 3개월",
                },
                "checks": {"quote_found": True},
            },
            {
                "reason": "TEXT_CHANGED",
                "source_id": "ncd-application-en",
                "change": {"added": ["x"]},
            },
        ],
        "llm_dismissed": [{"source_id": "ncd-application-en", "llm": {"quote": "q"}}],
    }
    deltas = deltas_from_report(report)
    assert [d.op for d in deltas] == ["REMOVE", "UPDATE", "ADD", "UNCLASSIFIED", "NONE"]
    assert deltas[1].new == 600 and deltas[2].value == 3 and deltas[2].country == "JP"
    routes = route_all(deltas, target.conditions(), policies_of(target))
    assert [routes[d.id].kind for d in deltas] == [
        "ESCALATE",
        "DATA",
        "ESCALATE",
        "ESCALATE",
        "NONE",
    ]
    assert "완화" in routes["D2"].risk  # 기준을 늘리는 변경은 승인 때 꼭 본다


def test_value_change_with_a_start_date_keeps_the_old_rule_until_the_day_before(target):
    policy = policies_of(target)["jp"]
    delta = Delta("D1", "UPDATE", rule_id="JP-IMPORT-diazepam-amount", field="value", new=0.6)
    delta.effective_from = "2027-01-01"
    note = apply_data(policy, delta, Route("DATA", "", "JP-IMPORT-diazepam-amount"), "2026-12-03")
    old, new = [r for r in policy["rules"] if r["rule_id"].startswith("JP-IMPORT-diazepam")]
    assert (old["value"], old["effective_until"]) == (1.2, "2026-12-31")
    assert (new["rule_id"], new["value"], new["effective_from"]) == (
        "JP-IMPORT-diazepam-amount@2027-01-01",
        0.6,
        "2027-01-01",
    )
    assert "2026-12-31까지로 닫고" in note


def test_new_rule_for_all_ingredients_gets_a_readable_id(target):
    policy = policies_of(target)["jp"]
    delta = Delta("D1", "ADD", ingredient_inn="*", condition_type="PERMIT_REQUIRED")
    apply_data(policy, delta, Route("DATA", ""), "2026-12-03")
    assert policy["rules"][-1]["rule_id"] == "JP-IMPORT-all-permit"


def test_static_checks_catch_unsafe_or_lazy_code(target):
    conditions = target.conditions()
    assert check_code(answer(), conditions) == []
    bad_handler = HANDLER.replace(
        'import type { ConditionHandler } from "../types.ts";',
        'import type { ConditionHandler } from "../types.ts";\nimport fs from "node:fs";',
    ).replace("input.travelDate;", "new Date().toISOString();")
    errors = check_code(answer(handler_ts=bad_handler), conditions)
    assert any("node:fs" in e for e in errors) and any("현재 시각" in e for e in errors)
    lazy_test = TEST.split('  it("정확히')[0] + "});\n"
    assert any("시험이 2개" in e for e in check_code(answer(test_ts=lazy_test), conditions))
    assert check_code(answer(condition_type="PROHIBITED"), conditions)  # 이미 있는 이름
    assert check_code(answer(condition_type="bad name"), conditions)
    assert any(
        ".only" in e or "건너뛰" in e
        for e in check_code(answer(test_ts=TEST.replace("it(", "it.only(", 1)), conditions)
    )


def test_registry_is_generated_from_the_condition_list(target):
    assert target.read(REGISTRY) == render_registry(target.conditions())


def test_failed_tests_are_fed_back_and_the_second_attempt_is_kept(target):
    broken = answer(handler_ts=HANDLER.replace("진단서가 유효함", "BROKEN"))
    client = FakeClient([broken, answer()])
    runner = FakeRunner()
    state = Harness(target, runner, client, log=lambda _: None).propose(scenario("S3"), "S3")
    assert state.status == "VALIDATED" and state.routes["D1"]["kind"] == "CODE"
    assert [a["validation"]["ok"] for a in state.attempts] == [False, True]
    retry_prompt = client.messages[1][1]["content"]
    assert "previous attempt failed" in retry_prompt and "expected true to be false" in retry_prompt
    assert set(state.files) == {
        MANIFEST,
        REGISTRY,
        "be/src/policies/conditions/medical_certificate_max_age.ts",
        "be/tests/policies/conditions/medical_certificate_max_age.test.ts",
        "data/policies/jp.json",
    }
    rule = json.loads(state.files["data/policies/jp.json"])["rules"][-1]
    assert (rule["condition_type"], rule["value"], rule["unit"]) == (
        "MEDICAL_CERTIFICATE_MAX_AGE",
        3,
        "months",
    )
    assert "MEDICAL_CERTIFICATE_MAX_AGE: medicalCertificateMaxAge.handle" in state.files[REGISTRY]
    assert runner.runs == 4  # 기준 코드, 실패한 시도, 통과한 시도, 최종 검증


def test_static_errors_are_fed_back_without_running_the_sandbox(target):
    unsafe = answer(
        handler_ts=HANDLER.replace("numberValue(rule);", "numberValue(rule); console.log(1);")
    )
    client = FakeClient([unsafe, answer()])
    runner = FakeRunner()
    state = Harness(target, runner, client, log=lambda _: None).propose(scenario("S3"), "S3")
    assert state.status == "VALIDATED"
    assert "console" in state.attempts[0]["static_errors"][0]
    assert runner.runs == 3  # 정적 검사에서 막힌 시도는 샌드박스를 쓰지 않는다


def test_model_can_decline_when_the_input_lacks_what_the_rule_needs(target):
    declined = answer(decision="ESCALATE", reason_ko="하루 복용량과 체류 일수가 입력에 없다")
    state = Harness(target, FakeRunner(), FakeClient([declined]), log=lambda _: None).propose(
        scenario("S3b"), "S3b"
    )
    assert state.status == "ESCALATED" and state.files == {}
    assert "체류 일수" in state.escalations[0]["reason"]


def test_attempts_have_a_limit(target):
    broken = answer(handler_ts=HANDLER.replace("진단서가 유효함", "BROKEN"))
    harness = Harness(
        target, FakeRunner(), FakeClient([broken] * 3), max_attempts=3, log=lambda _: None
    )
    state = harness.propose(scenario("S3"), "S3")
    assert state.status == "ESCALATED" and len(state.attempts) == 3
    assert "3번 시도" in state.escalations[0]["reason"]


def test_without_a_model_new_conditions_go_to_people(target):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(scenario("S3"), "S3")
    assert state.status == "ESCALATED" and "LLM 없이" in state.escalations[0]["reason"]


def test_broken_base_code_stops_before_any_patch(target):
    state = Harness(target, FakeRunner(base_ok=False), None, log=lambda _: None).propose(
        scenario("S1"), "S1"
    )
    assert state.status == "FAILED" and state.files == {}


def test_approval_applies_files_once_and_only_on_unchanged_code(target, tmp_path):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S1"), "S1", run_id="S1-test"
    )
    folder = write_proposal(state, target, tmp_path / "patches")
    assert "bromazolam" in (folder / "patch.diff").read_text(encoding="utf-8")
    assert "uv run python -m patcher approve S1-test" in (folder / "report.md").read_text("utf-8")
    assert "bromazolam" not in target.read("data/policies/jp.json")  # 제안만으로는 바뀌지 않는다
    assert approve(folder, target) == ["data/policies/jp.json"]
    assert "JP-IMPORT-bromazolam-permit" in target.read("data/policies/jp.json")
    assert json.loads((folder / "release.json").read_text())["status"] == "ACTIVE"
    with pytest.raises(ValueError, match="이미"):
        approve(folder, target)


def test_approval_refuses_when_the_code_changed_after_the_proposal(target, tmp_path):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S1"), "S1", run_id="S1-stale"
    )
    folder = write_proposal(state, target, tmp_path / "patches")
    (target.root / "data/policies/jp.json").write_text("{}\n", encoding="utf-8")
    with pytest.raises(ValueError, match="바뀌었다"):
        approve(folder, target)


docker = pytest.mark.skipif(DockerRunner().problem() is not None, reason="검증 이미지 없음")


@docker
def test_real_sandbox_accepts_a_correct_condition_and_reports_tsc_errors(target):
    runner = DockerRunner(timeout=240)
    state = Harness(target, runner, FakeClient([answer()]), log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3")
    )
    assert state.status == "VALIDATED", state.notes
    assert state.ground_truth["failed"] == 0 and state.ground_truth["total"] == 6
    assert state.validation["tests_total"] == 32  # 기존 28개 + 새 시험 4개
    changed = {row["id"]: (row["before"], row["after"]) for row in state.impact if row["changed"]}
    # 2026-08-01 발행 진단서는 여행일(2026-12-20) 기준 3개월이 지났다
    assert changed == {"etizolam-60mg-cert": ("NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED")}

    wrong_type = HANDLER.replace("const months = numberValue(rule);", "const months: string = 3;")
    result, _ = runner.validate(
        {**target.snapshot(), "be/src/policies/conditions/x.ts": wrong_type.encode()}, [], []
    )
    assert not result.ok and any("TS2322" in e for e in result.typecheck_errors)


def test_model_is_told_why_the_closest_existing_condition_does_not_fit(target):
    from patcher.codegen import build_messages

    (delta,) = scenario("S3")
    why = "DOCUMENT_REQUIRED 처리기로 나타낼 수 없는 규칙: 단위(months)를 받지 않는 조건"
    prompt = build_messages(target, delta, target.conditions(), why=why)[1]["content"]
    assert '"closest_existing_condition_type": "DOCUMENT_REQUIRED"' in prompt
    assert '"condition_type"' not in prompt and why in prompt
    assert "Create a NEW condition type" in prompt


S3_RIGHT = {
    "cert-4-months": "APPROVAL_REQUIRED",
    "cert-3-months-10-days": "APPROVAL_REQUIRED",
    "cert-2-months-25-days": "NO_RESTRICTION_FOUND",
    "cert-7-weeks": "NO_RESTRICTION_FOUND",
    "cert-no-date": "UNKNOWN",
    "prescription-only": "NO_RESTRICTION_FOUND",
}


def test_wrong_verdicts_in_the_answer_key_block_approval(target, tmp_path):
    inverted = {
        **S3_RIGHT,
        "cert-4-months": "NO_RESTRICTION_FOUND",
        "cert-7-weeks": "APPROVAL_REQUIRED",
    }
    harness = Harness(
        target, FakeRunner(verdicts=inverted), FakeClient([answer()]), log=lambda _: None
    )
    state = harness.propose(scenario("S3"), "S3", run_id="S3-truth", truth=truth_for("S3"))
    assert state.status == "VALIDATED"  # 모델이 쓴 시험은 통과했다
    truth = state.ground_truth
    assert (truth["total"], truth["failed"], truth["under"]) == (6, 2, 1)
    folder = write_proposal(state, target, tmp_path / "patches")
    report = (folder / "report.md").read_text(encoding="utf-8")
    assert "틀림: 과소판정" in report and "승인할 수 없다" in report
    assert "patcher approve" not in report
    with pytest.raises(ValueError, match="독립 정답"):
        approve(folder, target)


def test_answer_key_is_never_shown_to_the_model(target):
    client = FakeClient([answer()])
    Harness(target, FakeRunner(verdicts=S3_RIGHT), client, log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3")
    )
    prompts = json.dumps(client.messages, ensure_ascii=False)
    for case in truth_for("S3")["cases"]:
        assert case["id"] not in prompts and case["label_ko"] not in prompts
    assert "2026-09-10" not in prompts and "loratadine" not in prompts


def test_reviewer_can_check_a_saved_proposal_with_their_own_expectations(target, tmp_path):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S1"), "S1", run_id="S1-review"
    )
    folder = write_proposal(state, target, tmp_path / "patches")
    right = {"bromazolam": "APPROVAL_REQUIRED", "ibuprofen-unaffected": "NO_RESTRICTION_FOUND"}
    result = check_proposal(folder, target, truth_for("S1"), FakeRunner(verdicts=right))
    assert (result["total"], result["failed"]) == (2, 0)
    saved = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    assert saved["ground_truth"]["failed"] == 0
    assert "독립 정답 검사" in (folder / "report.md").read_text(encoding="utf-8")
    assert approve(folder, target) == ["data/policies/jp.json"]


def test_evaluation_scores_follow_the_plan_metrics(target):
    s1_meta = json.loads((SCENARIOS / "S1.json").read_text(encoding="utf-8"))
    s3_meta = json.loads((SCENARIOS / "S3.json").read_text(encoding="utf-8"))
    s4_meta = json.loads((SCENARIOS / "S4.json").read_text(encoding="utf-8"))
    right = {"bromazolam": "APPROVAL_REQUIRED"}
    s1 = Harness(target, FakeRunner(verdicts=right), None, log=lambda _: None).propose(
        scenario("S1"), "S1", truth=truth_for("S1")
    )
    inverted = {**S3_RIGHT, "cert-4-months": "NO_RESTRICTION_FOUND"}
    s3 = Harness(target, FakeRunner(verdicts=inverted), FakeClient([answer()]), log=lambda _: None)
    s3_state = s3.propose(scenario("S3"), "S3", truth=truth_for("S3"))
    s4 = Harness(target, FakeRunner(), None, log=lambda _: None).propose(scenario("S4"), "S4")
    rows = [judge(s1_meta, s1, 1), judge(s3_meta, s3_state, 1), judge(s4_meta, s4, 1)]
    assert [row["ok"] for row in rows] == [True, False, True]
    summary = summarize(rows)
    assert summary["success_rate"] == round(2 / 3, 3)
    assert summary["critical_under_classification"] == round(1 / 3, 3)  # 제한 대상 정답 3개 중 1개
    assert summary["appropriate_hold_rate"] == 1.0 and summary["over_hold_rate"] == 0.0
    assert summary["unnecessary_code_change_rate"] == 0.0  # S1은 코드를 건드리지 않았다


@docker
def test_real_sandbox_answer_key_catches_inverted_logic(target):
    inverted = HANDLER.replace(
        'return outcome(rule, expired, expired ? "진단서가 너무 오래됨" : "진단서가 유효함");',
        'return outcome(rule, !expired, expired ? "진단서가 너무 오래됨" : "진단서가 유효함");',
    )
    flipped_test = TEST.replace(
        '"2026-08-01")).triggered).toBe(true)', '"2026-08-01")).triggered).toBe(false)'
    ).replace('"2026-11-01")).triggered).toBe(false)', '"2026-11-01")).triggered).toBe(true)')
    flipped_test = flipped_test.replace(
        '"2026-09-20")).triggered).toBe(false)', '"2026-09-20")).triggered).toBe(true)'
    )
    client = FakeClient([answer(handler_ts=inverted, test_ts=flipped_test)])
    runner = DockerRunner(timeout=240)
    state = Harness(target, runner, client, log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3")
    )
    assert state.status == "VALIDATED", state.notes  # 거꾸로 된 처리기와 그 시험은 서로 맞는다
    truth = state.ground_truth
    assert truth["failed"] >= 2 and truth["under"] >= 1
