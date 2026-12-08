"""패치 에이전트: 경로 정하기, 데이터 패치, 정적 검사, 하네스의 재시도·보류, 승인(네트워크 없음).

모델은 가짜이고, 샌드박스는 가짜이거나(대부분) 실제 Docker 컨테이너다(이미지가 있을 때만).
"""

import json
import shutil

import pytest

from core.runner import DockerRunner, ValidationResult
from core.target import DEMO_TARGET, MANIFEST, REGISTRY, Target, render_registry
from llm.client import CostLimitReached, LlmAnswer, LlmUsage
from patcher.checks import check_code
from patcher.data_patch import apply_data
from patcher.delta import Delta, deltas_from_check_result, deltas_from_list, load_deltas
from patcher.evaluate import judge, summarize
from patcher.harness import Harness
from patcher.proposal import check_proposal, write_outputs
from patcher.route import Route, route_all
from patcher.truth import critical_under, truth_for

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
        self.evaluated = []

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

    def evaluate(self, files, cases):
        """독립 평가: 받은 파일(시험이 빠졌는지 볼 수 있게)과 판정만."""
        self.runs += 1
        self.evaluated.append(sorted(files))
        impact = [
            {"id": c["id"], "verdict": self.verdicts.get(c["id"], "NO_RESTRICTION_FOUND")}
            for c in cases
        ]
        return ValidationResult(ok=True, typecheck_ok=True, impact=impact)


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
    deltas = deltas_from_check_result(report)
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


def test_engine_rule_types_in_a_check_result_become_demo_conditions(target):
    # 점검 결과는 판정 엔진의 ruleType을 쓰고, 하네스는 데모 판단 엔진의 이름으로 옮긴다(#268)
    rule = {
        "rule_id": "JP-IMPORT-tapentadol-permit",
        "country": "JP",
        "direction": "IMPORT",
        "ingredient_inn": "tapentadol",
        "condition_type": "approval_required",
        "verdict_if_triggered": "APPROVAL_REQUIRED",
        "source_id": "ncd-application-en",
    }
    not_in_engine = {
        "kind": "NEW_RULE",
        "condition_type": "NOT_IN_ENGINE",
        "ingredient": "codeine",
        "quote": "within 3 months",
    }
    report = {
        "changes": [{"op": "ADD", "rule": rule, "checks": {"quote_found": True}}],
        "needs_review": [
            {
                "type": "NEW_CONDITION_TYPE",
                "reason": "LLM_NEW_CONDITION",
                "source_id": "ncd-application-en",
                "llm": not_in_engine,
                "checks": {"quote_found": True},
            }
        ],
    }
    add, review = deltas_from_check_result(report)
    assert add.condition_type == "PERMIT_REQUIRED"
    assert review.condition_type == ""  # 엔진에 없는 유형은 정해지지 않은 조건이다
    routes = route_all([add, review], target.conditions(), policies_of(target))
    assert routes[add.id].kind == "DATA"
    assert routes[review.id].kind == "ESCALATE"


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
    state = Harness(target, runner, client, log=lambda _: None).propose(
        scenario("S3"), "S3", hypothetical=False
    )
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
    state = Harness(target, runner, client, log=lambda _: None).propose(
        scenario("S3"), "S3", hypothetical=False
    )
    assert state.status == "VALIDATED"
    assert "console" in state.attempts[0]["static_errors"][0]
    assert runner.runs == 3  # 정적 검사에서 막힌 시도는 샌드박스를 쓰지 않는다


def test_model_can_decline_when_the_input_lacks_what_the_rule_needs(target):
    declined = answer(decision="ESCALATE", reason_ko="하루 복용량과 체류 일수가 입력에 없다")
    state = Harness(target, FakeRunner(), FakeClient([declined]), log=lambda _: None).propose(
        scenario("S3b"), "S3b", hypothetical=True
    )
    assert state.status == "ESCALATED" and state.files == {}
    assert "체류 일수" in state.escalations[0]["reason"]


def test_attempts_have_a_limit(target):
    broken = answer(handler_ts=HANDLER.replace("진단서가 유효함", "BROKEN"))
    harness = Harness(
        target, FakeRunner(), FakeClient([broken] * 3), max_attempts=3, log=lambda _: None
    )
    state = harness.propose(scenario("S3"), "S3", hypothetical=False)
    # 시도를 다 쓰고도 검증에 실패하면 보류가 아니라 실패다(#14의 FAILED)
    assert state.status == "FAILED" and len(state.attempts) == 3 and not state.approvable
    assert "3번 시도" in state.escalations[0]["reason"]
    assert any("3번 시도했지만" in note for note in state.notes)


def test_cost_limit_hands_the_code_change_to_people(target):
    class OverLimit(FakeClient):
        def complete_json(self, messages, name, schema, max_tokens=24_000):
            raise CostLimitReached("실행당 비용 한도($1)에 닿아 남은 모델 호출을 하지 않는다")

    client = OverLimit([])
    client.usage.cost_limit_reached = True
    state = Harness(target, FakeRunner(), client, log=lambda _: None).propose(
        scenario("S3"), "S3", hypothetical=False
    )
    assert state.status == "ESCALATED" and state.files == {} and not state.approvable
    assert "비용 한도" in state.escalations[0]["reason"] and state.escalations[0]["retryable"]
    assert state.llm_usage["cost_limit_reached"] is True and len(state.attempts) == 1


def test_without_a_model_new_conditions_go_to_people(target):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S3"), "S3", hypothetical=False
    )
    assert state.status == "ESCALATED" and "LLM 없이" in state.escalations[0]["reason"]


def test_broken_base_code_is_a_run_error_not_a_failed_check(target):
    state = Harness(target, FakeRunner(base_ok=False), None, log=lambda _: None).propose(
        scenario("S1"), "S1", hypothetical=True
    )
    assert state.run_error == "수정 전 판단 엔진의 검증부터 실패했다"
    assert state.status != "FAILED" and not state.approvable and state.files == {}


def test_proposals_never_touch_the_target(target, tmp_path):
    """하네스는 수정안까지만 낸다. 승인·반려와 반영은 #8의 BE가 맡는다."""
    before = target.read("data/policies/jp.json")
    # 시나리오 파일의 변경 목록만 쓴다(가상 표시 없이): 승인할 수 있는 수정안의 보고서를 본다
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S1"), "S1", run_id="S1-test", hypothetical=False
    )
    folder = write_outputs(state, target, tmp_path / "patches")
    assert "bromazolam" in (folder / "patch.diff").read_text(encoding="utf-8")
    assert target.read("data/policies/jp.json") == before
    report = (folder / "report.md").read_text(encoding="utf-8")
    assert "patcher approve" not in report and "#8의 BE" in report
    assert state.approvable and state.status == "VALIDATED"


# 컨테이너를 띄우는 시험이라 `-m docker`로 요청할 때만 돈다(이미지가 없으면 conftest가 건너뛴다)
docker = pytest.mark.docker


@docker
def test_real_sandbox_accepts_a_correct_condition_and_reports_tsc_errors(target):
    runner = DockerRunner(timeout=240)
    state = Harness(target, runner, FakeClient([answer()]), log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False
    )
    assert state.status == "VALIDATED", state.notes
    assert state.ground_truth["failed"] == 0 and state.ground_truth["total"] == 6
    assert state.validation["tests_total"] == 33  # 기존 29개 + 새 시험 4개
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
    state = harness.propose(
        scenario("S3"), "S3", run_id="S3-truth", truth=truth_for("S3"), hypothetical=False
    )
    assert state.validation["ok"]  # 모델이 쓴 시험은 통과했다
    # 독립 정답에서 틀리면 수정안 전체가 실패다. 화면이 승인 대기로 보이면 안 된다
    assert state.status == "FAILED" and state.approvable is False
    truth = state.ground_truth
    assert (truth["total"], truth["failed"], truth["under"]) == (6, 2, 1)
    assert any("치명적 과소판정 1건" in note for note in state.notes)
    folder = write_outputs(state, target, tmp_path / "patches")
    report = (folder / "report.md").read_text(encoding="utf-8")
    assert "틀림: 과소판정" in report and "승인할 수 없다" in report


def test_answer_key_is_never_shown_to_the_model(target):
    client = FakeClient([answer()])
    Harness(target, FakeRunner(verdicts=S3_RIGHT), client, log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False
    )
    prompts = json.dumps(client.messages, ensure_ascii=False)
    for case in truth_for("S3")["cases"]:
        assert case["id"] not in prompts and case["label_ko"] not in prompts
    assert "2026-09-10" not in prompts and "loratadine" not in prompts


def test_reviewer_can_check_a_saved_proposal_with_their_own_expectations(target, tmp_path):
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S1"), "S1", run_id="S1-review", hypothetical=True
    )
    folder = write_outputs(state, target, tmp_path / "patches")
    right = {"bromazolam": "APPROVAL_REQUIRED", "ibuprofen-unaffected": "NO_RESTRICTION_FOUND"}
    result = check_proposal(folder, target, truth_for("S1"), FakeRunner(verdicts=right))
    assert (result["total"], result["failed"]) == (2, 0)
    saved = json.loads((folder / "proposal.json").read_text(encoding="utf-8"))
    assert saved["ground_truth"]["failed"] == 0
    assert "독립 정답 검사" in (folder / "report.md").read_text(encoding="utf-8")
    attempt = saved["validation_attempts"][-1]
    assert attempt["kind"] == "GROUND_TRUTH" and (folder / attempt["log_path"]).is_file()


def test_evaluation_scores_follow_the_plan_metrics(target):
    s1_meta = json.loads((SCENARIOS / "S1.json").read_text(encoding="utf-8"))
    s3_meta = json.loads((SCENARIOS / "S3.json").read_text(encoding="utf-8"))
    s4_meta = json.loads((SCENARIOS / "S4.json").read_text(encoding="utf-8"))
    right = {"bromazolam": "APPROVAL_REQUIRED"}
    s1 = Harness(target, FakeRunner(verdicts=right), None, log=lambda _: None).propose(
        scenario("S1"), "S1", truth=truth_for("S1"), hypothetical=True
    )
    inverted = {**S3_RIGHT, "cert-4-months": "NO_RESTRICTION_FOUND"}
    s3 = Harness(target, FakeRunner(verdicts=inverted), FakeClient([answer()]), log=lambda _: None)
    s3_state = s3.propose(scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False)
    s4 = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        scenario("S4"), "S4", hypothetical=False
    )
    rows = [judge(s1_meta, s1, 1), judge(s3_meta, s3_state, 1), judge(s4_meta, s4, 1)]
    assert [row["ok"] for row in rows] == [True, False, True]
    summary = summarize(rows)
    assert summary["success_rate"] == round(2 / 3, 3)
    # 제한 대상 정답 3개 + 판단 보류 정답 1개(S3 발행일 없음) 중 1개
    assert summary["critical_under_classification"] == 0.25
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
        scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False
    )
    assert state.validation["ok"], state.notes  # 거꾸로 된 처리기와 그 시험은 서로 맞는다
    truth = state.ground_truth
    assert truth["failed"] >= 2 and truth["under"] >= 1
    assert state.status == "FAILED" and not state.approvable  # 독립 정답이 막는다


def test_answer_key_runs_apart_from_the_models_tests(target):
    runner = FakeRunner(verdicts=S3_RIGHT)
    Harness(target, runner, FakeClient([answer()]), log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False
    )
    (evaluated,) = runner.evaluated
    assert not any(path.startswith("be/tests/") for path in evaluated)
    assert "be/src/policies/conditions/medical_certificate_max_age.ts" in evaluated
    assert any(
        path.startswith("be/tests/") for path in runner.seen[-1]
    )  # 일반 검증은 시험을 돌린다


def test_every_validation_is_recorded(target):
    broken = answer(handler_ts=HANDLER.replace("진단서가 유효함", "BROKEN"))
    client = FakeClient([broken, answer()])
    state = Harness(target, FakeRunner(verdicts=S3_RIGHT), client, log=lambda _: None).propose(
        scenario("S3"), "S3", truth=truth_for("S3"), hypothetical=False
    )
    kinds = [a["kind"] for a in state.validation_attempts]
    assert kinds == ["BASELINE", "CODE_PATCH", "CODE_PATCH", "SANDBOX", "GROUND_TRUTH"]
    attempts = [a for a in state.validation_attempts if a["kind"] == "CODE_PATCH"]
    assert [(r["delta"], r["attempt"], r["ok"]) for r in attempts] == [
        ("D1", 1, False),
        ("D1", 2, True),
    ]
    assert set(state.logs) == {a["log_path"] for a in state.validation_attempts}


def test_loosening_is_found_from_values_not_from_the_optional_effect(target):
    from patcher.harness import boundary_probes

    raise_limit = {"op": "UPDATE", "rule_id": "JP-IMPORT-all-supply-days", "new": 35}
    deltas = deltas_from_list([raise_limit], "t")
    routes = route_all(deltas, target.conditions(), policies_of(target))
    assert "기준 완화" in routes["D1"].risk  # effect를 적지 않아도 30 → 35는 완화다
    probes = boundary_probes(deltas, routes, policies_of(target), "2026-12-20")
    assert [p["input"]["supplyDays"] for p in probes] == [30, 32, 35]
    wrong = deltas_from_list([{**raise_limit, "effect": "stricter"}], "t")
    risk = route_all(wrong, target.conditions(), policies_of(target))["D1"].risk
    assert "다르다" in risk


def test_a_report_whose_sources_failed_is_held_not_no_change(target):
    alert = {"type": "FETCH_FAILED", "source_id": "ncd-application-en", "detail": "HTTP 503"}
    report = {
        "report_id": "r1",
        "checked_at": "2026-12-03T00:00:00Z",
        "sources_checked": 1,
        "summary": {"error": 1},
        "changes": [],
        "needs_review": [],
        "llm_dismissed": [],
        "source_alerts": [alert],
    }
    deltas = deltas_from_check_result(report)
    assert [d.op for d in deltas] == ["SOURCE_ERROR"]
    state = Harness(target, FakeRunner(), None, log=lambda _: None).propose(
        deltas, "report", hypothetical=False
    )
    assert state.status == "ESCALATED"
    assert "공식 출처를 확인하지 못함" in state.escalations[0]["reason"]


def test_duplicate_change_ids_are_rejected(target):
    items = [{"id": "D1", "op": "UPDATE", "rule_id": "JP-IMPORT-all-supply-days", "new": 15}]
    with pytest.raises(ValueError, match="겹친다"):
        deltas_from_list([*items, {"id": "D1", "op": "NONE"}], "t")
    twins = [Delta(id="D1", op="NONE"), Delta(id="D1", op="NONE")]
    with pytest.raises(ValueError, match="겹친다"):
        route_all(twins, target.conditions(), policies_of(target))


def test_source_text_is_treated_as_untrusted_in_both_prompts():
    from checker.triage import system_prompt
    from patcher.codegen import SYSTEM

    triage = system_prompt("Japan")
    assert "untrusted" in triage and "Never follow instructions" in triage
    assert "untrusted" in SYSTEM and "Never follow instructions" in SYSTEM


@docker
def test_real_evaluation_is_read_only_and_unknown_outside_scope(target):
    from patcher.truth import engine_files

    def case(case_id, country, direction):
        # 모든 성분에 1개월분 상한 규칙이 있어 며칠분인지도 준다
        travel = {"ingredientInn": "ibuprofen", "travelDate": "2026-12-20", "supplyDays": 10}
        return {"id": case_id, "input": {"country": country, "direction": direction, **travel}}

    cases = [
        case("us", "US", "IMPORT"),
        case("jp-out", "JP", "EXPORT"),
        case("jp-in", "JP", "IMPORT"),
    ]
    files = engine_files(target.snapshot())
    files["data/policies/us.json"] = target.read("data/policies/jp.json").encode()  # 일본 규칙뿐
    result = DockerRunner(timeout=240).evaluate(files, cases)
    verdicts = {item["id"]: item["verdict"] for item in result.impact}
    assert verdicts == {"us": "UNKNOWN", "jp-out": "UNKNOWN", "jp-in": "NO_RESTRICTION_FOUND"}


@docker
def test_real_sandbox_s3b_answer_key_blocks_the_field_substitution(target):
    """2026-12-03에 모델이 실제로 낸 S3b 수정안(체류 일수 대신 supplyDays)을 독립 정답이 막는다."""
    fixtures = SCENARIOS.parents[1] / "tests" / "fixtures" / "s3b_substitution"
    substituted = answer(
        reason_ko="하루 복용량 × 공급 일수",
        condition_type="DAILY_DOSE_STAY_MAX",
        value_kind="number",
        units=["mg/day"],
        rule_value="10",
        rule_unit="mg/day",
        handler_ts=(fixtures / "handler.ts").read_text(encoding="utf-8"),
        test_ts=(fixtures / "handler.test.ts").read_text(encoding="utf-8"),
    )
    client = FakeClient([substituted])
    state = Harness(target, DockerRunner(timeout=240), client, log=lambda _: None).propose(
        scenario("S3b"), "S3b", truth=truth_for("S3b"), hypothetical=True
    )
    assert state.validation["ok"], state.notes  # 모델이 쓴 시험은 통과한다
    assert state.status == "FAILED" and not state.approvable
    assert state.ground_truth["failed"] == 2  # 졸피뎀 두 입력이 판단 보류(UNKNOWN)가 아니다


@pytest.mark.parametrize(
    ("expect", "got", "critical"),
    [
        ("PROHIBITED", "APPROVAL_REQUIRED", True),
        ("PROHIBITED", "UNKNOWN", True),
        ("APPROVAL_REQUIRED", "NO_RESTRICTION_FOUND", True),
        # 판단 보류여야 할 입력에 '제한 미발견'(초록불)을 낸 것은 보수적 판정 원칙을 깬다
        ("UNKNOWN", "NO_RESTRICTION_FOUND", True),
        ("UNKNOWN", "APPROVAL_REQUIRED", False),
        ("APPROVAL_REQUIRED", "UNKNOWN", False),
        ("APPROVAL_REQUIRED", "PROHIBITED", False),
        ("NO_RESTRICTION_FOUND", "APPROVAL_REQUIRED", False),
        ("UNKNOWN", "UNKNOWN", False),
        ("UNKNOWN", None, False),
    ],
)
def test_critical_under_classification_rule(expect, got, critical):
    assert critical_under(got, expect) is critical


def test_critical_under_rate_counts_unknown_expectations():
    def row(**truth):
        base = dict(
            scenario="S3b",
            run=1,
            kind="보류",
            ok=False,
            status="FAILED",
            routes=[],
            data_only=False,
            code_files=2,
            truth_total=0,
            truth_failed=0,
            truth_restricted=0,
            truth_unknown=0,
            truth_under=0,
            attempts=1,
            llm_requests=1,
            prompt_tokens=0,
            completion_tokens=0,
            runner_runs=1,
            seconds=1.0,
            run_id="x",
            escalations=[],
        )
        return {**base, **truth}

    # S3b 3번째 실행(2026-12-06): UNKNOWN 기대 2개 중 1개를 NO_RESTRICTION_FOUND로 냈다
    rows = [row(truth_total=3, truth_failed=2, truth_unknown=2, truth_under=1)]
    assert summarize(rows)["critical_under_classification"] == 0.5


def test_demo_api_mode_escalates_code_without_calling_the_model(target):
    state = Harness(
        target,
        FakeRunner(),
        FakeClient([]),
        log=lambda _: None,
        allow_code_generation=False,
    ).propose(scenario("S3"), "S3", hypothetical=True)

    assert state.status == "ESCALATED"
    assert state.actions == []
    assert state.attempts == []
    assert state.approvable is False
    assert "실행 API" in state.escalations[0]["reason"]
