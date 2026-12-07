import { expect, test } from "vitest";
import { describeMedication } from "../src/policies/medication-detail.js";
import type {
  AssessmentRule,
  AssessmentData,
} from "../src/entity/assessment.js";

test("상세 요약은 목적지 분류에 맞는 며칠분 조건과 공식 근거를 보여 준다", () => {
  const data: AssessmentData = {
    policyVersion: "release-1",
    policyCommitSha: "commit-1",
    medicationDataVersion: "version-1",
    reviewedOn: "2026-12-06",
    productName: "가상 의약품",
    medicationClass: "PRESCRIPTION",
    destinationClass: "UNREVIEWED",
    destinationClasses: { JP: "OTHER" },
    ingredients: [],
    rules: [],
  };
  const evidence = [{ url: "https://example.test/jp", locator: "제1조" }];
  const rule: AssessmentRule = {
    id: "jp-other",
    type: "days_supply_limit",
    parameters: {
      maxDays: 60,
      doseSource: "APPROVED_MAX",
      onExceed: "APPROVAL_REQUIRED",
    },
    targetType: "DESTINATION_CLASS",
    targetMedicationClass: null,
    targetDestinationClass: "OTHER",
    targetIngredientIds: [],
    evidence,
  };
  const detail = describeMedication(
    {
      medicationId: "medication-1",
      productName: data.productName,
      manufacturer: null,
      dosageForm: null,
      medicationClass: data.medicationClass,
      approvedDosage: null,
      category: null,
      imageUrl: null,
      strengths: [],
    },
    data,
    [
      { countryCode: "JP", rule },
      {
        countryCode: "JP",
        rule: {
          ...rule,
          id: "jp-unreviewed",
          targetDestinationClass: "UNREVIEWED",
          parameters: {
            maxDays: 30,
            doseSource: "APPROVED_MAX",
            onExceed: "APPROVAL_REQUIRED",
          },
        },
      },
    ]
  );
  expect(detail.countrySummaries.noRestrictionOrConditional).toEqual([
    expect.objectContaining({
      countryCode: "JP",
      status: "APPROVAL_REQUIRED",
      summary: "60일분 초과 시 사전 승인·서류 필요",
      evidence,
    }),
  ]);
});
