import { assessmentBatch } from "./support/assessment-batch.js";
import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import type { AssessmentData } from "../src/entity/assessment.js";

/**
 * 공식 근거는 있지만 현재 입력으로 자동 확정할 수 없는 규정(`requires_review`)의 판정.
 * 일본 데모 정책(#51)의 개인 반입·모다피닐·슈도에페드린 규정이 이 유형이다.
 */
const medicationId = "11111111-1111-4111-8111-111111111111";
const evidence = [{ url: "https://example.test/jp", locator: "§1" }];
const data: AssessmentData = {
  policyVersion: "release-1",
  policyCommitSha: "a".repeat(40),
  medicationDataVersion: "version-1",
  reviewedOn: "2026-12-06",
  productName: "가상 해열제정",
  medicationClass: "OTC",
  destinationClass: "UNREVIEWED",
  maxDaily: null,
  ingredients: [
    {
      ingredientId: "paracetamol",
      whoInn: "paracetamol",
      amount: "500",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
  rules: [
    {
      id: "jp-personal-import-review",
      type: "requires_review",
      parameters: {},
      targetType: "ALL",
      targetMedicationClass: null,
      targetIngredientIds: [],
      evidence,
    },
    {
      id: "jp-paracetamol-allowed",
      type: "no_restriction_found",
      parameters: {},
      targetType: "INGREDIENTS",
      targetMedicationClass: null,
      targetIngredientIds: ["paracetamol"],
      evidence,
    },
  ],
};

const app = createApp({
  internalToken: "test-token",
  checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  searchMedications: async () => [],
  loadAssessments: async () => assessmentBatch(new Map([[medicationId, data]])),
});

test("requires_review 기준은 근거와 함께 판단 보류가 되고 제한 미발견보다 앞선다", async () => {
  const response = await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [{ medicationId, quantity: 2, unit: "tablet" }],
    })
    .expect(200);
  const result = assessmentResult.parse(response.body);

  const [medication] = result.medications;
  expect(medication.status).toBe("UNKNOWN");
  expect(medication.rules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "jp-personal-import-review",
        status: "UNKNOWN",
        displayLabel: "판단 보류",
        evidence,
      }),
      expect.objectContaining({
        id: "jp-paracetamol-allowed",
        status: "NO_RESTRICTION_FOUND",
        // 무조건 반입 가능으로 오해하지 않도록 확인 범위를 문구에 밝힌다.
        displayLabel: "확인 범위 내 제한 미발견",
      }),
    ])
  );
});
