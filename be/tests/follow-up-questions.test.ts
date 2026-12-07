import { assessmentBatch } from "./support/assessment-batch.js";
import request from "supertest";
import { describe, expect, test } from "vitest";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import type { AssessmentData } from "../src/entity/assessment.js";
import { createApp } from "../src/app.js";

/**
 * 일본 며칠분 기준과 추가 질문(본인 1일 복용량)의 판정 계약(#66, ADR-0008).
 * 규정 값은 가상이며, 실제 일본 값과 공식 근거는 #51 → #67에서 넣는다.
 */
const rx = "11111111-1111-4111-8111-111111111111";
const otc = "22222222-2222-4222-8222-222222222222";
const otcWithoutMax = "33333333-3333-4333-8333-333333333333";
const rxBanned = "44444444-4444-4444-8444-444444444444";
const otcCapsuleMax = "55555555-5555-4555-8555-555555555555";

const evidence = [{ url: "https://example.test/jp", locator: "제2조" }];
const rules: AssessmentData["rules"] = [
  {
    id: "jp-rx-days",
    type: "days_supply_limit",
    parameters: {
      maxDays: 30,
      doseSource: "TRAVELER",
      onExceed: "APPROVAL_REQUIRED",
    },
    targetType: "MEDICATION_CLASS",
    targetMedicationClass: "PRESCRIPTION",
    targetIngredientIds: [],
    evidence,
  },
  {
    id: "jp-otc-days",
    type: "days_supply_limit",
    parameters: {
      maxDays: 60,
      doseSource: "APPROVED_MAX",
      onExceed: "APPROVAL_REQUIRED",
    },
    targetType: "MEDICATION_CLASS",
    targetMedicationClass: "OTC",
    targetIngredientIds: [],
    evidence,
  },
  {
    id: "jp-banned",
    type: "prohibited",
    parameters: {},
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetIngredientIds: ["banned"],
    evidence,
  },
];

function medication(
  medicationClass: AssessmentData["medicationClass"],
  ingredientId: string,
  maxDaily: AssessmentData["maxDaily"]
): AssessmentData {
  return {
    policyVersion: "release-1",
    policyCommitSha: "a".repeat(40),
    medicationDataVersion: `version-${ingredientId}`,
    reviewedOn: "2026-12-04",
    productName: `가상 ${ingredientId}정`,
    medicationClass,
    destinationClass: "UNREVIEWED",
    maxDaily,
    ingredients: [
      {
        ingredientId,
        whoInn: ingredientId,
        amount: "10",
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ],
    rules,
  };
}

const catalog = new Map<string, AssessmentData>([
  [rx, medication("PRESCRIPTION", "rx-ingredient", null)],
  [otc, medication("OTC", "otc-ingredient", { quantity: "8", unit: "tablet" })],
  [otcWithoutMax, medication("OTC", "otc-unknown-max", null)],
  [rxBanned, medication("PRESCRIPTION", "banned", null)],
  [
    otcCapsuleMax,
    medication("OTC", "otc-capsule-max", { quantity: "4", unit: "capsule" }),
  ],
]);

const app = createApp({
  internalToken: "test-token",
  checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  searchMedications: async () => [],
  loadAssessments: async () => assessmentBatch(catalog),
});

type Rule = { id: string; status: string; reason: string };
type Result = {
  medications: { medicationId: string; status: string; rules: Rule[] }[];
  questions: unknown[];
  ingredientTotals: { whoInn: string; amount: string | null }[];
};

async function assess(body: object) {
  const response = await request(app)
    .post("/api/assessments")
    .send({ destination: "JP", ...body })
    .expect(200);
  // 응답이 OpenAPI 계약(판정 응답 DTO)을 그대로 지키는지 함께 확인한다.
  expect(assessmentResult.parse(response.body)).toEqual(response.body);
  return response.body as Result;
}

function ruleOf(result: Result, medicationId: string, ruleId: string) {
  return result.medications
    .find((item) => item.medicationId === medicationId)!
    .rules.find(({ id }) => id === ruleId)!;
}

const rxQuestionId = `TRAVELER_DAILY_DOSE:${rx}`;
const rxWithQuantity = { medicationId: rx, quantity: 60, unit: "tablet" };

describe("전문의약품의 본인 1일 복용량 추가 질문", () => {
  test("답하기 전에는 질문을 답변 대기로 돌려주고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({ medications: [rxWithQuantity] });

    expect(result.questions).toEqual([
      {
        questionId: rxQuestionId,
        kind: "TRAVELER_DAILY_DOSE",
        medicationId: rx,
        ruleIds: ["jp-rx-days"],
        unit: "tablet",
        state: "AWAITING_ANSWER",
        prompt: expect.stringContaining("tablet"),
      },
    ]);
    expect(ruleOf(result, rx, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
    });
    expect(result.medications[0].status).toBe("UNKNOWN");
    // 확인된 성분 총량은 답과 상관없이 유지된다.
    expect(result.ingredientTotals).toMatchObject([
      { whoInn: "rx-ingredient", amount: "600" },
    ]);
  });

  test.each([
    [2, "NO_RESTRICTION_FOUND"], // 60 ÷ 2 = 30일분: 기준과 같으면 제한 미발견
    [1.5, "APPROVAL_REQUIRED"], // 60 ÷ 1.5 = 40일분: 기준을 넘음
  ])(
    "본인 1일 복용량 %s tablet으로 다시 보내면 며칠분으로 %s 판정한다",
    async (amount, status) => {
      const result = await assess({
        medications: [rxWithQuantity],
        answers: [{ questionId: rxQuestionId, value: { amount } }],
      });

      expect(result.questions).toMatchObject([
        { questionId: rxQuestionId, state: "ANSWERED" },
      ]);
      expect(ruleOf(result, rx, "jp-rx-days").status).toBe(status);
      expect(result.medications[0].status).toBe(status);
    }
  );

  test("모름으로 답하면 질문은 모름으로 남고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({
      medications: [rxWithQuantity],
      answers: [{ questionId: rxQuestionId, dontKnow: true }],
    });

    expect(result.questions).toMatchObject([
      { questionId: rxQuestionId, state: "DONT_KNOW" },
    ]);
    expect(ruleOf(result, rx, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다.",
    });
  });

  test("수량이 없는 품목은 묻지 않고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({ medications: [{ medicationId: rx }] });

    expect(result.questions).toEqual([]);
    expect(ruleOf(result, rx, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "반입 수량이 없어 며칠분을 계산할 수 없습니다.",
    });
  });

  test("같은 품목을 여러 줄로 담으면 수량을 합쳐 며칠분을 계산하고 질문은 하나만 만든다", async () => {
    const half = { medicationId: rx, quantity: 20, unit: "tablet" };
    const result = await assess({
      medications: [half, half],
      answers: [{ questionId: rxQuestionId, value: { amount: 1 } }],
    });

    expect(result.questions).toMatchObject([
      { questionId: rxQuestionId, ruleIds: ["jp-rx-days"], state: "ANSWERED" },
    ]);
    // 20 + 20 = 40일분: 줄마다 20일분으로 나눠 기준을 피하지 못한다.
    for (const medication of result.medications)
      expect(medication.status).toBe("APPROVAL_REQUIRED");
  });

  test("같은 품목의 줄마다 단위가 다르면 합치지 않고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({
      medications: [
        { medicationId: rx, quantity: 20, unit: "tablet" },
        { medicationId: rx, quantity: 2, unit: "box" },
      ],
    });

    expect(result.questions).toEqual([]);
    expect(ruleOf(result, rx, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason:
        "반입 수량과 1일 복용량의 단위가 달라 며칠분을 계산할 수 없습니다.",
    });
  });

  test("수량에 단위가 없으면 묻지 않고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({
      medications: [{ medicationId: rx, quantity: 20 }],
    });

    expect(result.questions).toEqual([]);
    expect(ruleOf(result, rx, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "반입 수량의 단위가 없어 며칠분을 계산할 수 없습니다.",
    });
  });

  test("금지 기준과 답변 대기가 함께 있으면 대표 판정은 반입 금지이고 보류 이유는 기준에 남는다", async () => {
    const result = await assess({
      medications: [{ medicationId: rxBanned, quantity: 10, unit: "tablet" }],
    });

    expect(result.medications[0].status).toBe("PROHIBITED");
    expect(ruleOf(result, rxBanned, "jp-banned").status).toBe("PROHIBITED");
    expect(ruleOf(result, rxBanned, "jp-rx-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
    });
  });
});

describe("일반의약품의 허가 1일 최대 복용량 기준", () => {
  test.each([
    [480, "NO_RESTRICTION_FOUND"], // 480 ÷ 8 = 60일분
    [488, "APPROVAL_REQUIRED"], // 61일분
  ])(
    "질문 없이 허가 1일 최대 복용량으로 %s tablet을 %s 판정한다",
    async (quantity, status) => {
      const result = await assess({
        medications: [{ medicationId: otc, quantity, unit: "tablet" }],
      });

      expect(result.questions).toEqual([]);
      expect(ruleOf(result, otc, "jp-otc-days").status).toBe(status);
    }
  );

  test("허가 1일 최대 복용량이 없으면 묻지 않고 그 기준만 판단 보류로 둔다", async () => {
    const result = await assess({
      medications: [
        { medicationId: otcWithoutMax, quantity: 10, unit: "tablet" },
      ],
    });

    expect(result.questions).toEqual([]);
    expect(ruleOf(result, otcWithoutMax, "jp-otc-days")).toMatchObject({
      status: "UNKNOWN",
      reason: "허가 1일 최대 복용량을 확인하지 못했습니다.",
    });
  });

  test("1일 복용량과 반입 수량의 단위가 다르면 환산하지 않고 판단 보류로 둔다", async () => {
    const result = await assess({
      medications: [
        { medicationId: otcCapsuleMax, quantity: 10, unit: "tablet" },
      ],
    });

    expect(ruleOf(result, otcCapsuleMax, "jp-otc-days")).toMatchObject({
      status: "UNKNOWN",
      reason:
        "반입 수량과 1일 복용량의 단위가 달라 며칠분을 계산할 수 없습니다.",
    });
  });
});

describe("답변 요청 형식", () => {
  test("지금 필요하지 않은 질문의 답은 오류 없이 무시한다", async () => {
    const result = await assess({
      medications: [{ medicationId: otc, quantity: 10, unit: "tablet" }],
      answers: [{ questionId: rxQuestionId, value: { amount: 1 } }],
    });

    expect(result.questions).toEqual([]);
  });

  test.each([
    [{ questionId: rxQuestionId, value: { amount: 0 } }],
    [{ questionId: rxQuestionId, value: { amount: 1 }, dontKnow: true }],
    [{ questionId: rxQuestionId, dontKnow: false }],
    [{ value: { amount: 1 } }],
  ])("형식이 틀린 답 %j는 400으로 거절한다", async (answer) => {
    await request(app)
      .post("/api/assessments")
      .send({
        destination: "JP",
        medications: [rxWithQuantity],
        answers: [answer],
      })
      .expect(400)
      .expect(({ body }) =>
        expect(body.code).toBe("INVALID_ASSESSMENT_REQUEST")
      );
  });
});
