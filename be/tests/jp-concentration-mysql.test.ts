import { afterAll, beforeAll, expect, test } from "vitest";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 일본 각성제 원료·코데인 함유 비율 판정(#209, #461). 성분 함량·제제 총중량·염 형태로 유리 염기(각성제 원료)
 * 또는 표시 염(코데인류) 비율을 계산해 기준과 성분별로 비교한다. 저장소 정책 원본을 MySQL에 적재하고 판정 API로 확인한다.
 * 결정: #177(각성제 원료), #178(코데인), #204(마약 허가 문구), D1(유리 염기 환산)
 *
 * #461에서 함유 비율(`percentage`) 직접 입력은 계산식으로 바뀌었다. 같은 호의 성분을 합산하던 비교도
 * 성분별 비교가 되었다(`calculation`이 성분별로 따로 잰다).
 */
const stimulantPermit =
  "입국 2주 전까지 입국 공항을 관할하는 마약취체부에 휴대 수입 허가를 신청하세요. 신청서, 의사 진단서, 품명 확인 자료, 반송용 봉투가 필요하고 수수료는 없습니다. 허가 없이 반입할 수 있는 양은 없습니다.";
const belowStimulantLimit =
  "각성제 원료 함량 기준 이하라 이 허가는 필요 없습니다.";
const narcoticPermit =
  "입국 2주 전까지 입국 공항을 관할하는 마약취체부에 마약 휴대 수입 허가를 신청하세요. 신청서, 발행 3개월 이내의 의사 진단서, 약 포장 사진이 필요하고 수수료는 없습니다. 허가 없이 반입할 수 있는 양은 없으며, 본인이 직접 휴대해야 합니다.";

const tablet = (
  whoInn: string,
  amount: string | null,
  unitTotal: string | null,
  saltForm: string | null = null
): TestMedication => ({
  medicationClass: "OTC",
  dosageForm: "tablet",
  unitTotal: unitTotal ? { amount: unitTotal, unit: "mg" } : null,
  ingredients: [
    {
      whoInn,
      amount,
      amountUnit: amount ? "mg" : null,
      basisQuantity: "1",
      basisUnit: "tablet",
      saltForm,
    },
  ],
});

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      // 슈다페드정: 슈도에페드린염산염 60mg ÷ 정제 235mg, 유리 염기 환산 0.8192 → 20.92%
      sudafed: tablet("pseudoephedrine", "60", "235", "hydrochloride"),
      // 염산염 30mg × 0.8192 ÷ 정제 473mg → 5.196%
      coldS: tablet("pseudoephedrine", "30", "473", "hydrochloride"),
      // 정제 총중량을 모르면 비율을 계산할 수 없다
      unknownRatio: tablet("pseudoephedrine", "60", null, "hydrochloride"),
      // 코데인류는 표시 염 질량 ÷ 정제 총중량이고 1%는 경계 이하다
      codeineAtLimit: tablet("codeine", "10", "1000"),
      codeineOver: tablet("dihydrocodeine", "10.1", "1000"),
      selegiline: tablet("selegiline", null, null),
      // 같은 규정의 성분이라도 성분별로 따로 잰다(합산하지 않는다): 각 4.1%
      ephedrines: {
        medicationClass: "OTC",
        dosageForm: "tablet",
        unitTotal: { amount: "200", unit: "mg" },
        ingredients: [
          {
            whoInn: "ephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            saltForm: "hydrochloride",
          },
          {
            whoInn: "pseudoephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            saltForm: "hydrochloride",
          },
        ],
      },
      // 메틸에페드린은 다른 규정이라 따로 비교한다.
      ephedrineAndMethylephedrine: {
        medicationClass: "OTC",
        dosageForm: "tablet",
        unitTotal: { amount: "200", unit: "mg" },
        ingredients: [
          {
            whoInn: "ephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            saltForm: "hydrochloride",
          },
          {
            whoInn: "methylephedrine",
            amount: "10",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
            saltForm: "hydrochloride",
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
          locator: expect.stringContaining("別表第一号"),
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
      reason: expect.stringContaining("5.19"),
      nextAction: belowStimulantLimit,
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "함유 비율이 없는 품목은 수량이 없어 기준을 넘는 것으로 보고 승인 필요다",
  async () => {
    expect(await ruleOf("unknownRatio", "concentration_limit")).toMatchObject({
      status: "APPROVAL_REQUIRED",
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
          locator: expect.stringContaining("別表第一第二十三号"),
        }),
      ]),
    });
  }
);

test.skipIf(!testDatabaseUrl)(
  "같은 규정의 성분도 성분별로 따로 비교하고 다른 규정의 성분도 따로 비교한다",
  async () => {
    expect(await ruleOf("ephedrines", "concentration_limit")).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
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
