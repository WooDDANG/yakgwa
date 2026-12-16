import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { travelerDoseQuestionId } from "../src/policies/days-supply.js";
import { medicationDetailResult } from "../src/dto/medication-detail.dto.js";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 일본 개인 반입 기간 한도(#208). 품목의 목적지 분류에 따라 30일분·60일분 기준을 고른다.
 * 저장소 정책 원본을 MySQL에 적재하고 판정 API로 확인한다. 결정: #175
 */
const importConfirmation =
  "출국 전 온라인(impconf.mhlw.go.jp)으로 수입확인증을 신청하세요. 처방전·의사 지시서와 여정표가 필요하고, 도착 공항 관할 후생국(関東信越·近畿)이 처리하며, 2~3 영업일이 걸립니다. 발급본을 소지하세요.";
const withinLimit = "본인 사용에 한해 별도 절차 없이 휴대할 수 있습니다.";

const tablet = (fields: Partial<TestMedication> = {}): TestMedication => ({
  medicationClass: "OTC",
  ingredients: [
    {
      whoInn: "loxoprofen",
      amount: "60",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
  ...fields,
});

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      // 한국 분류와 무관하게 일본 목적지 분류를 쓴다.
      other: tablet({
        medicationClass: "PRESCRIPTION",
        maxDaily: { quantity: "3", unit: "tablet" },
        destinationClasses: { JP: "OTHER" },
      }),
      prescription: tablet({
        maxDaily: { quantity: "8", unit: "tablet" },
        destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
      }),
      prescriptionWithoutMaxDaily: tablet({
        destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
      }),
      unreviewed: tablet({ maxDaily: { quantity: "1", unit: "tablet" } }),
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

const assessOne = async (
  name: string,
  quantity?: number,
  dailyDose?: number
) => {
  const medicationId = policy.medicationId(name);
  const result = await policy.assess({
    destination: "JP",
    medications: [
      quantity === undefined
        ? { medicationId }
        : { medicationId, quantity, unit: "tablet" },
    ],
    answers:
      dailyDose === undefined
        ? []
        : [
            {
              questionId: travelerDoseQuestionId(medicationId),
              value: { amount: dailyDose, unit: "tablet" },
            },
          ],
  });
  const [medication] = result.medications;
  const daysSupply = medication.rules.filter(
    ({ type }) => type === "days_supply_limit"
  );
  // 목적지 분류마다 기준이 하나만 적용된다.
  expect(daysSupply).toHaveLength(1);
  return { result, medication, rule: daysSupply[0] };
};

test.skipIf(!testDatabaseUrl)(
  "그 외 범주는 허가 1일 최대 복용량으로 60일분까지 이내이고 넘으면 수입확인증 안내가 나온다",
  async () => {
    const within = await assessOne("other", 180);
    expect(within.rule).toMatchObject({
      targetType: "DESTINATION_CLASS",
      status: "NO_RESTRICTION_FOUND",
      reason: expect.stringContaining("60일분"),
      nextAction: withinLimit,
    });
    // 일본 전체에 걸던 판단 보류 규정이 없어져 대표 판정이 가려지지 않는다.
    expect(within.medication.status).toBe("NO_RESTRICTION_FOUND");
    expect(within.medication.nextAction).toBe(withinLimit);

    const exceeded = await assessOne("other", 183);
    expect(exceeded.rule).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("61일분"),
      nextAction: importConfirmation,
      evidence: expect.arrayContaining([
        expect.objectContaining({
          locator: expect.stringContaining("218조의2의4"),
        }),
      ]),
    });
    expect(exceeded.medication.status).toBe("APPROVAL_REQUIRED");
    expect(exceeded.medication.nextAction).toBe(importConfirmation);
  }
);

test.skipIf(!testDatabaseUrl)(
  "처방약 범주는 본인 1일 복용량(8정)에 답하면 30일분 기준을 판정한다",
  async () => {
    const within = await assessOne("prescription", 240, 8);
    expect(within.result.questions).toEqual([
      expect.objectContaining({ state: "ANSWERED" }),
    ]);
    expect(within.rule).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
      reason: expect.stringContaining("30일분"),
    });

    const exceeded = await assessOne("prescription", 241, 8);
    expect(exceeded.rule).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("30.2일분"),
      nextAction: importConfirmation,
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "본인 1일 복용량에 답하지 않은 처방약 범주는 이 기준만 판단 보류하고 질문한다",
  async () => {
    const { result, rule } = await assessOne("prescription", 30);
    expect(rule).toMatchObject({
      status: "UNKNOWN",
      reason: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
    });
    expect(result.questions).toEqual([
      expect.objectContaining({ state: "AWAITING_ANSWER" }),
    ]);
  }
);

test.skipIf(!testDatabaseUrl)(
  "허가 1일 최대 복용량이 없어도 본인 1일 복용량에 답하면 며칠분을 계산한다",
  async () => {
    const { rule } = await assessOne("prescriptionWithoutMaxDaily", 31, 1);
    expect(rule).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("31일분"),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "목적지 분류를 검토하지 않은 품목은 허가 1일 최대 복용량으로 30일분까지 이내이고 31일분에서 초과다",
  async () => {
    const within = await assessOne("unreviewed", 30);
    expect(within.rule.status).toBe("NO_RESTRICTION_FOUND");
    expect(within.result.questions).toEqual([]);

    const exceeded = await assessOne("unreviewed", 31);
    expect(exceeded.rule).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("31일분"),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "수량이 없으면 기간 한도 기준을 넘는 것으로 보고 승인 필요다",
  async () => {
    const { rule } = await assessOne("other");
    expect(rule).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining(
        "반입 수량이 없어 며칠분을 계산할 수 없습니다."
      ),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "품목 상세의 나라별 요약도 그 나라의 목적지 분류로 기간 한도 기준을 고른다",
  async () => {
    const detail = async (name: string) => {
      const response = await request(policy.app)
        .get(`/api/medications/${policy.medicationId(name)}`)
        .expect(200);
      const { countrySummaries } = medicationDetailResult.parse(response.body);
      return Object.values(countrySummaries)
        .flat()
        .find(({ countryCode }) => countryCode === "JP");
    };
    expect(await detail("other")).toMatchObject({
      status: "APPROVAL_REQUIRED",
      summary: "60일분 초과 시 사전 승인·서류 필요",
    });
    const prescription = await detail("prescription");
    expect(prescription?.evidence).not.toContainEqual(
      expect.objectContaining({
        locator: expect.stringContaining("검토하지 않은"),
      })
    );
    expect(prescription).toMatchObject({
      summary: "30일분 초과 시 사전 승인·서류 필요",
    });
  }
);
