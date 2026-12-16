import { expect, test } from "vitest";
import type { AssessmentResponse } from "../../features/assessment/types";
import type { HistoryDetail } from "../../features/history/historyDetail";
import { assessmentResult } from "../../test/assessmentFixtures";
import { passFromAssessment, passFromHistoryDetail } from "../model/passes";
import type { DemoTrip } from "../model/types";
import { resultDetailsOf, resultEvidenceOf } from "./resultDetails";

const trip: DemoTrip = {
  mode: "detailed",
  origin: "KR",
  destination: "JP",
  purpose: "",
  stayDays: 0,
  startDate: "",
  items: [
    { medicationId: "00000000-0000-4000-8000-000000000001", quantity: "" },
  ],
};

// 이전 공용 fixture에 새 필수 계약 필드를 채우고 반환 타입으로 계약을 검사한다.
function responseFixture(): AssessmentResponse {
  const base = assessmentResult();
  return {
    ...base,
    medications: base.medications.map(
      (medication, index): AssessmentResponse["medications"][number] => ({
        ...medication,
        status: index === 0 ? "APPROVAL_REQUIRED" : "UNKNOWN",
        rules: medication.rules.map((rule) => ({
          ...rule,
          targetType: "ALL",
          status: "APPROVAL_REQUIRED",
          nextAction: null,
        })),
        requiredProcedures:
          index === 0
            ? [
                {
                  type: "IMPORT_CONFIRMATION",
                  guidance: "반입 확인 서류를 준비하세요.",
                  basis: medication.rules.map((rule) => ({
                    ruleId: rule.id,
                    evidence: rule.evidence,
                  })),
                },
              ]
            : [],
      })
    ),
    coverage: {
      ...base.coverage,
      areas: [
        { ...base.coverage.areas[0], area: "CUSTOMS", status: "REVIEWED" },
        {
          ...base.coverage.areas[1],
          area: "PHARMACEUTICAL",
          status: "PARTIAL",
        },
        {
          ...base.coverage.areas[2],
          area: "CONTROLLED_SUBSTANCE",
          status: "UNSUPPORTED",
        },
      ],
    },
  };
}

test("판정 응답과 기록 상세의 정책·적용 범위·공식 근거를 그대로 보존한다", () => {
  const response = responseFixture();
  const pass = passFromAssessment(response, trip);
  expect(pass.metadata).toMatchObject({
    policyVersion: response.policyVersion,
    policyCommitSha: response.policyCommitSha,
    medicationDataVersion: response.medicationDataVersion,
    reviewedOn: response.reviewedOn,
    referenceSources: response.referenceSources,
    disclaimer: response.disclaimer,
    scope: response.scope,
    coverage: response.coverage,
  });
  expect(pass.medications[0].rules).toEqual(response.medications[0].rules);
  expect(pass.medications[0].requiredProcedures).toEqual(
    response.medications[0].requiredProcedures
  );
  const saved: HistoryDetail = {
    ...responseFixture(),
    historyId: "saved",
    input: { medications: [] },
    scope: undefined,
    coverage: undefined,
  };
  const restored = passFromHistoryDetail("saved", saved);
  expect(restored.metadata?.policyVersion).toBe(saved.policyVersion);
  expect(restored.metadata?.scope).toBeUndefined();
  expect(restored.metadata?.coverage).toBeUndefined();
  expect(restored.questions).toBeUndefined();
});

test("API 규칙의 사유를 표시하고 근거가 없는 판단 보류에도 가짜 규칙을 추가하지 않는다", () => {
  const response = responseFixture();
  const pass = passFromAssessment(response, trip);
  const approved = resultDetailsOf(pass.medications[0]);
  expect(approved.reviewReasons[0]).toMatchObject({
    id: response.medications[0].rules[0].id,
    description: response.medications[0].rules[0].reason,
  });
  const unknown = resultDetailsOf(pass.medications[1]);
  expect(unknown.reviewReasons).toHaveLength(1);
  expect(unknown.reviewReasons[0].description).toBe(
    response.medications[1].reason
  );
  expect(unknown.reviewReasons[0].evidence).toEqual([]);
  expect(unknown.prohibitedReasons).toEqual([]);
  expect(unknown.actions[0].description).toBe(
    response.medications[1].nextAction
  );
});

test("인용문 번역과 확인일을 보존하며 인용이 없는 근거에 예시 문장을 만들지 않는다", () => {
  expect(
    resultEvidenceOf([
      {
        url: "https://example.gov",
        locator: "제1조",
        authority: "기관",
        checkedOn: "2026-12-14",
        translation: "공식 인용의 번역",
      },
    ])
  ).toEqual([
    {
      url: "https://example.gov",
      title: "기관 · 제1조",
      quote: undefined,
      checkedOn: "2026-12-14",
      translation: "공식 인용의 번역",
    },
  ]);
});
