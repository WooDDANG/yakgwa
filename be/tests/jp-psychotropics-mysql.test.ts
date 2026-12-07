import { afterAll, beforeAll, expect, test } from "vitest";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 일본 향정신성의약품 총량 판정(#207). 담은 모든 약의 같은 성분 합계를 麻向法 시행규칙
 * 별표 제1의 휴대 한도와 비교한다. 저장소 정책 원본을 MySQL에 적재하고 판정 API로 확인한다.
 * 결정: #176
 */
const certificate =
  "입국할 때 처방 의사가 발행한 증명 서류(처방전 사본, 또는 성명·질병명·필요성·약 이름과 수량·서명·발행일을 적은 진단서)를 소지하세요. 마약단속부에 미리 신청할 필요는 없습니다.";
const withinLimit =
  "향정신성의약품 휴대 한도 이내라 별도 서류가 필요 없습니다.";

// 실제 품목처럼 1일 최대 복용량과 일본 처방약 범주를 둬서 며칠분 기준은 이내가 되게 한다.
const tablet = (whoInn: string, amount: string): TestMedication => ({
  medicationClass: "PRESCRIPTION",
  maxDaily: { quantity: "1", unit: "tablet" },
  destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
  ingredients: [
    {
      whoInn,
      amount,
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
});

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      // 프로비질정·모다닐정과 같은 모다피닐 200 mg 정제
      provigil: tablet("modafinil", "200"),
      modanil: tablet("modafinil", "200"),
      zolpidem: tablet("zolpidem", "10"),
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

const assess = (medications: [string, number | undefined][]) =>
  policy.assess({
    destination: "JP",
    medications: medications.map(([name, quantity]) =>
      quantity === undefined
        ? { medicationId: policy.medicationId(name) }
        : { medicationId: policy.medicationId(name), quantity, unit: "tablet" }
    ),
  });

const quantityRules = (
  result: Awaited<ReturnType<typeof assess>>,
  index: number
) =>
  result.medications[index].rules.filter(
    ({ type }) => type === "quantity_limit"
  );

test.skipIf(!testDatabaseUrl)(
  "모다피닐 두 품목 15정씩은 합계 6000 mg으로 한도 이내이고 서류가 필요 없다",
  async () => {
    const result = await assess([
      ["provigil", 15],
      ["modanil", 15],
    ]);
    for (const index of [0, 1]) {
      expect(quantityRules(result, index)).toMatchObject([
        { status: "NO_RESTRICTION_FOUND", nextAction: withinLimit },
      ]);
    }
    expect(
      result.ingredientDecisions.find(({ whoInn }) => whoInn === "modafinil")
    ).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
      maximum: "6000",
      unit: "mg",
      knownSubtotal: "6000",
    });
    expect(
      result.medications.map(({ rules }) =>
        rules.some(({ type }) => type === "requires_review")
      )
    ).toEqual([false, false]);
  }
);

test.skipIf(!testDatabaseUrl)(
  "15정과 16정이면 합계 6200 mg으로 사전 승인·서류 필요이고 제품별 기여량과 합계가 나온다",
  async () => {
    const result = await assess([
      ["provigil", 15],
      ["modanil", 16],
    ]);
    expect(quantityRules(result, 1)).toMatchObject([
      {
        status: "APPROVAL_REQUIRED",
        nextAction: certificate,
        evidence: expect.arrayContaining([
          expect.objectContaining({
            locator: expect.stringContaining("제27조"),
          }),
        ]),
      },
    ]);
    // 처방약 범주의 며칠분 기준이 묻는 본인 1일 복용량에 답하면 대표 다음 행동은 서류 소지 안내다.
    const answered = await policy.assess({
      destination: "JP",
      medications: [
        {
          medicationId: policy.medicationId("provigil"),
          quantity: 15,
          unit: "tablet",
        },
        {
          medicationId: policy.medicationId("modanil"),
          quantity: 16,
          unit: "tablet",
        },
      ],
      answers: result.questions.map(({ questionId }) => ({
        questionId,
        value: { amount: 1 },
      })),
    });
    expect(answered.medications[1]).toMatchObject({
      status: "APPROVAL_REQUIRED",
      nextAction: certificate,
    });
    expect(
      result.ingredientDecisions.find(({ whoInn }) => whoInn === "modafinil")
    ).toMatchObject({
      status: "APPROVAL_REQUIRED",
      maximum: "6000",
      knownSubtotal: "6200",
      contributions: [
        {
          medicationId: policy.medicationId("provigil"),
          amount: "3000",
          unit: "mg",
        },
        {
          medicationId: policy.medicationId("modanil"),
          amount: "3200",
          unit: "mg",
        },
      ],
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "한 품목의 수량을 모르면 확인된 합계가 한도 이하일 때 판단 보류이고 이미 넘었으면 초과다",
  async () => {
    const unknown = await assess([
      ["provigil", 15],
      ["modanil", undefined],
    ]);
    expect(quantityRules(unknown, 0)).toMatchObject([{ status: "UNKNOWN" }]);

    const exceeded = await assess([
      ["provigil", 31],
      ["modanil", undefined],
    ]);
    expect(quantityRules(exceeded, 0)).toMatchObject([
      { status: "APPROVAL_REQUIRED", nextAction: certificate },
    ]);
  }
);

test.skipIf(!testDatabaseUrl)(
  "졸피뎀은 300 mg까지 이내이고 넘으면 사전 승인·서류 필요다",
  async () => {
    expect(quantityRules(await assess([["zolpidem", 30]]), 0)).toMatchObject([
      { status: "NO_RESTRICTION_FOUND" },
    ]);
    expect(quantityRules(await assess([["zolpidem", 31]]), 0)).toMatchObject([
      { status: "APPROVAL_REQUIRED" },
    ]);
  }
);
