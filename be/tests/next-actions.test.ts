import { assessmentBatch } from "./support/assessment-batch.js";
import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import type {
  AssessmentRule,
  AssessmentData,
} from "../src/entity/assessment.js";

/** 규정의 판정 상태별 다음 행동(#206). 기준별 항목과 품목의 대표 다음 행동에 나온다. */
const medicationId = "11111111-1111-4111-8111-111111111111";
const evidence = [{ url: "https://example.test/jp", locator: "§1" }];
const doNotBring = "일본에 반입할 수 없으니 가져가지 마세요.";
const askBureau = "마약취체부에 문의하세요.";

type Rule = AssessmentRule;
const rule = (
  id: string,
  type: string,
  nextActions?: Rule["nextActions"]
): Rule => ({
  id,
  type,
  parameters: {},
  targetType: "INGREDIENTS",
  targetMedicationClass: null,
  targetIngredientIds: ["metamfetamine"],
  evidence,
  nextActions,
});

async function assess(rules: Rule[]) {
  const data: AssessmentData = {
    policyVersion: "release-1",
    policyCommitSha: "a".repeat(40),
    medicationDataVersion: "version-1",
    reviewedOn: "2026-12-06",
    productName: "가상 각성제정",
    medicationClass: "PRESCRIPTION",
    destinationClass: "UNREVIEWED",
    maxDaily: null,
    ingredients: [
      {
        ingredientId: "metamfetamine",
        whoInn: "metamfetamine",
        amount: "5",
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ],
    rules,
  };
  const app = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
    searchMedications: async () => [],
    loadAssessments: async () =>
      assessmentBatch(new Map([[medicationId, data]])),
  });
  const response = await request(app)
    .post("/api/assessments")
    .send({ destination: "JP", medications: [{ medicationId }] })
    .expect(200);
  return assessmentResult.parse(response.body).medications[0];
}

test("기준별 항목에 그 기준이 판정된 상태의 다음 행동이 나온다", async () => {
  const medication = await assess([
    rule("jp-prohibited", "prohibited", {
      PROHIBITED: doNotBring,
      UNKNOWN: askBureau,
    }),
    rule("jp-plain", "approval_required"),
  ]);
  expect(medication.rules).toEqual([
    expect.objectContaining({ id: "jp-prohibited", nextAction: doNotBring }),
    expect.objectContaining({ id: "jp-plain", nextAction: null }),
  ]);
});

test("대표 다음 행동은 대표 판정을 만든 기준의 다음 행동을 쓴다", async () => {
  const medication = await assess([
    rule("jp-review", "requires_review", { UNKNOWN: askBureau }),
    rule("jp-prohibited", "prohibited", { PROHIBITED: doNotBring }),
  ]);
  expect(medication.status).toBe("PROHIBITED");
  expect(medication.nextAction).toBe(doNotBring);
});

test("대표 판정을 만든 기준에 다음 행동이 없으면 상태별 고정 문구를 쓴다", async () => {
  const medication = await assess([
    rule("jp-prohibited", "prohibited"),
    rule("jp-review", "requires_review", { UNKNOWN: askBureau }),
  ]);
  expect(medication.status).toBe("PROHIBITED");
  expect(medication.nextAction).toBe(
    "해당 의약품의 반입을 피하고 공식 안내를 확인하세요."
  );
});
