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

// 성분별 한도(mg). 1정에 한도만큼 든 정제로 1정은 한도와 같고 2정은 넘는다.
const limits = {
  methylphenidate: "2160",
  zolpidem: "300",
  alprazolam: "72",
  lorazepam: "90",
  diazepam: "1200",
  phentermine: "1125",
};

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      // 프로비질정·모다닐정과 같은 모다피닐 200 mg 정제
      provigil: tablet("modafinil", "200"),
      modanil: tablet("modafinil", "200"),
      ...Object.fromEntries(
        Object.entries(limits).map(([whoInn, mg]) => [
          whoInn,
          tablet(whoInn, mg),
        ])
      ),
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

/** 담을 품목. 정 수가 없으면 반입 수량을 모르는 품목이다. */
type Line = { name: string; tablets?: number };

const request = (lines: Line[]) =>
  lines.map(({ name, tablets }) =>
    tablets === undefined
      ? { medicationId: policy.medicationId(name) }
      : {
          medicationId: policy.medicationId(name),
          quantity: tablets,
          unit: "tablet",
        }
  );

/**
 * 일본 판정을 받는다. `answerDailyDose`면 처방약 범주의 며칠분 기준이 묻는
 * 본인 1일 복용량에 1정으로 답한 판정을 돌려준다.
 */
const assess = async (lines: Line[], answerDailyDose = false) => {
  const result = await policy.assess({
    destination: "JP",
    medications: request(lines),
  });
  if (!answerDailyDose) return result;
  return policy.assess({
    destination: "JP",
    medications: request(lines),
    answers: result.questions.map(({ questionId }) => ({
      questionId,
      value: { amount: 1 },
    })),
  });
};

type Result = Awaited<ReturnType<typeof assess>>;

const quantityRules = (result: Result, index: number) =>
  result.medications[index].rules.filter(
    ({ type }) => type === "quantity_limit"
  );

const modafinilDecision = (result: Result) =>
  result.ingredientDecisions.find(({ whoInn }) => whoInn === "modafinil");

test.skipIf(!testDatabaseUrl)(
  "모다피닐 두 품목 15정씩은 합계 6000 mg이라 제한 미발견이고 서류가 필요 없다고 안내한다",
  async () => {
    const result = await assess([
      { name: "provigil", tablets: 15 },
      { name: "modanil", tablets: 15 },
    ]);
    for (const index of [0, 1]) {
      expect(quantityRules(result, index)).toMatchObject([
        { status: "NO_RESTRICTION_FOUND", nextAction: withinLimit },
      ]);
    }
    expect(modafinilDecision(result)).toMatchObject({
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
  "15정과 16정이면 합계 6200 mg이라 사전 승인·서류 필요이고 제품별 기여량과 합계가 나온다",
  async () => {
    const lines = [
      { name: "provigil", tablets: 15 },
      { name: "modanil", tablets: 16 },
    ];
    const result = await assess(lines);
    expect(quantityRules(result, 1)).toMatchObject([
      {
        status: "APPROVAL_REQUIRED",
        nextAction: certificate,
        evidence: expect.arrayContaining([
          expect.objectContaining({
            locator: expect.stringContaining("제27조"),
          }),
          expect.objectContaining({
            locator: expect.stringContaining("総量一覧表"),
          }),
        ]),
      },
    ]);
    expect(modafinilDecision(result)).toMatchObject({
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
    // 며칠분 기준이 이내가 되면 대표 다음 행동은 서류 소지 안내다.
    expect((await assess(lines, true)).medications[1]).toMatchObject({
      status: "APPROVAL_REQUIRED",
      nextAction: certificate,
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "한 품목의 수량을 모르면 확인된 합계가 한도 이하일 때 판단 보류이고 이미 넘었으면 사전 승인·서류 필요다",
  async () => {
    const unknown = await assess([
      { name: "provigil", tablets: 15 },
      { name: "modanil" },
    ]);
    expect(quantityRules(unknown, 0)).toMatchObject([{ status: "UNKNOWN" }]);

    const exceeded = await assess([
      { name: "provigil", tablets: 31 },
      { name: "modanil" },
    ]);
    expect(quantityRules(exceeded, 0)).toMatchObject([
      { status: "APPROVAL_REQUIRED", nextAction: certificate },
    ]);
  }
);

test.skipIf(!testDatabaseUrl).each(Object.entries(limits))(
  "%s는 한도(%s mg)와 같으면 제한 미발견이고 넘으면 사전 승인·서류 필요다",
  async (name) => {
    expect(
      quantityRules(await assess([{ name, tablets: 1 }]), 0)
    ).toMatchObject([{ status: "NO_RESTRICTION_FOUND" }]);
    expect(
      quantityRules(await assess([{ name, tablets: 2 }]), 0)
    ).toMatchObject([{ status: "APPROVAL_REQUIRED" }]);
  }
);
