import { afterAll, beforeAll, expect, test } from "vitest";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 일본 각성제 원료·코데인 함유 비율 판정(#209). 품목의 성분별 함유 비율(`percentage`)을
 * 기준과 비교한다. 저장소 정책 원본을 MySQL에 적재하고 판정 API로 확인한다.
 * 결정: #177(각성제 원료), #178(코데인), #204(마약 허가 문구)
 */
const stimulantPermit =
  "입국 2주 전까지 입국 공항을 관할하는 마약취체부에 휴대 수입 허가를 신청하세요. 신청서, 의사 진단서, 품명 확인 자료, 반송용 봉투가 필요하고 수수료는 없습니다. 허가 없이 반입할 수 있는 양은 없습니다.";
const belowStimulantLimit =
  "각성제 원료 함량 기준 이하라 이 허가는 필요 없습니다.";
const narcoticPermit =
  "입국 2주 전까지 입국 공항을 관할하는 마약취체부에 마약 휴대 수입 허가를 신청하세요. 신청서, 발행 3개월 이내의 의사 진단서, 약 포장 사진이 필요하고 수수료는 없습니다. 허가 없이 반입할 수 있는 양은 없으며, 본인이 직접 휴대해야 합니다.";

const tablet = (whoInn: string, percentage: string | null): TestMedication => ({
  medicationClass: "OTC",
  ingredients: [
    {
      whoInn,
      amount: "30",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
      percentage,
    },
  ],
});

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      // 슈다페드정·타이레놀콜드-에스정의 슈도에페드린 비율(유리 염기 ÷ 정제 전체 질량)
      sudafed: tablet("pseudoephedrine", "20.92"),
      coldS: tablet("pseudoephedrine", "5.20"),
      unknownRatio: tablet("pseudoephedrine", null),
      codeineAtLimit: tablet("codeine", "1"),
      codeineOver: tablet("dihydrocodeine", "1.01"),
      selegiline: tablet("selegiline", null),
      // 에페드린·슈도에페드린은 같은 호(별표 제1호)라 함유 비율을 합쳐 비교한다.
      ephedrines: {
        medicationClass: "OTC",
        ingredients: [
          {
            whoInn: "ephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            percentage: "6",
          },
          {
            whoInn: "pseudoephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            percentage: "6",
          },
        ],
      },
      // 메틸에페드린은 다른 호(별표 제3호)라 따로 비교한다.
      ephedrineAndMethylephedrine: {
        medicationClass: "OTC",
        ingredients: [
          {
            whoInn: "ephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            percentage: "6",
          },
          {
            whoInn: "methylephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            percentage: "6",
          },
        ],
      },
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

const ruleOf = async (name: string, type: string) => {
  const result = await policy.assess({
    destination: "JP",
    medications: [{ medicationId: policy.medicationId(name) }],
  });
  const rules = result.medications[0].rules.filter(
    (rule) => rule.type === type
  );
  expect(rules).toHaveLength(1);
  return rules[0];
};

test.skipIf(!testDatabaseUrl)(
  "슈도에페드린 비율이 10%를 넘으면 사전 승인·서류 필요이고 각성제 원료 사전 허가 안내가 나온다",
  async () => {
    expect(await ruleOf("sudafed", "concentration_limit")).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("20.92%"),
      nextAction: stimulantPermit,
      evidence: expect.arrayContaining([
        expect.objectContaining({
          locator: expect.stringContaining("별표 제1호"),
        }),
      ]),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "슈도에페드린 비율이 10% 이하면 그 기준은 제한 미발견이고 허가가 필요 없다고 안내한다",
  async () => {
    expect(await ruleOf("coldS", "concentration_limit")).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
      reason: expect.stringContaining("5.2%"),
      nextAction: belowStimulantLimit,
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "함유 비율이 없는 품목은 그 기준만 판단 보류다",
  async () => {
    expect(await ruleOf("unknownRatio", "concentration_limit")).toMatchObject({
      status: "UNKNOWN",
      reason: expect.stringContaining("함유 비율"),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "코데인류는 1%까지 이내이고 넘으면 마약 허가 안내가 나온다",
  async () => {
    expect(await ruleOf("codeineAtLimit", "concentration_limit")).toMatchObject(
      { status: "NO_RESTRICTION_FOUND" }
    );
    expect(await ruleOf("codeineOver", "concentration_limit")).toMatchObject({
      status: "APPROVAL_REQUIRED",
      nextAction: narcoticPermit,
      evidence: expect.arrayContaining([
        expect.objectContaining({
          locator: expect.stringContaining("제78호"),
        }),
      ]),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "같은 호의 성분은 함유 비율을 합쳐 비교하고 다른 호의 성분은 따로 비교한다",
  async () => {
    expect(await ruleOf("ephedrines", "concentration_limit")).toMatchObject({
      status: "APPROVAL_REQUIRED",
      reason: expect.stringContaining("12%"),
    });
    const result = await policy.assess({
      destination: "JP",
      medications: [
        { medicationId: policy.medicationId("ephedrineAndMethylephedrine") },
      ],
    });
    const limits = result.medications[0].rules.filter(
      (rule) => rule.type === "concentration_limit"
    );
    expect(limits).toHaveLength(2);
    expect(limits.map(({ status }) => status)).toEqual([
      "NO_RESTRICTION_FOUND",
      "NO_RESTRICTION_FOUND",
    ]);
  }
);

test.skipIf(!testDatabaseUrl)(
  "셀레길린은 함량과 관계없이 사전 승인·서류 필요다",
  async () => {
    expect(await ruleOf("selegiline", "approval_required")).toMatchObject({
      status: "APPROVAL_REQUIRED",
      nextAction: stimulantPermit,
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "슈도에페드린 판단 보류 규정은 더 이상 적용되지 않는다",
  async () => {
    const result = await policy.assess({
      destination: "JP",
      medications: [{ medicationId: policy.medicationId("coldS") }],
    });
    expect(
      result.medications[0].rules.filter(
        (rule) => rule.type === "requires_review"
      )
    ).toEqual([]);
  }
);
