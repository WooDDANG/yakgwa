import { afterAll, beforeAll, expect, test } from "vitest";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
  type TestMedication,
} from "./support/policy-mysql.js";

/**
 * 일본 반입 금지·마약 성분군 판정(#206). 저장소 정책 원본을 MySQL에 적재하고 판정 API로 확인한다.
 * 결정: #178(반입 금지 성분군), #204(마약 허가 규칙)
 */
const doNotBring =
  "일본에 반입할 수 없습니다. 본국에서 처방받은 약이라도 휴대해 들어갈 수 없으니 가져가지 마세요.";
const narcoticPermit =
  "입국 2주 전까지 입국 공항을 관할하는 마약취체부에 마약 휴대 수입 허가를 신청하세요. 신청서, 발행 3개월 이내의 의사 진단서, 약 포장 사진이 필요하고 수수료는 없습니다. 허가 없이 반입할 수 있는 양은 없으며, 본인이 직접 휴대해야 합니다.";

const tablet = (whoInn: string, amount: string): TestMedication => ({
  medicationClass: "PRESCRIPTION",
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

// 응답의 기준 ID는 규정 버전 ID라서, 기준은 규칙 유형과 대상 성분으로 찾는다.
let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      metamfetamine: tablet("metamfetamine", "5"),
      oxycodone: tablet("oxycodone", "10"),
      methadone: tablet("methadone", "10"),
      pentazocine: tablet("pentazocine", "25"),
      buprenorphine: tablet("buprenorphine", "0.2"),
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

const assessOne = async (name: string, quantity?: number) => {
  const result = await policy.assess({
    destination: "JP",
    medications: [
      quantity
        ? { medicationId: policy.medicationId(name), quantity, unit: "tablet" }
        : { medicationId: policy.medicationId(name) },
    ],
  });
  return result.medications[0];
};

test.skipIf(!testDatabaseUrl)(
  "반입 금지 성분이 든 품목은 대표 판정이 반입 금지이고 가져가지 말라는 다음 행동과 근거가 나온다",
  async () => {
    const medication = await assessOne("metamfetamine", 10);
    expect(medication.status).toBe("PROHIBITED");
    expect(medication.nextAction).toBe(doNotBring);
    expect(medication.rules).toContainEqual(
      expect.objectContaining({
        type: "prohibited",
        targetIngredientIds: expect.arrayContaining(["metamfetamine"]),
        status: "PROHIBITED",
        nextAction: doNotBring,
        evidence: expect.arrayContaining([
          expect.objectContaining({
            url: expect.stringContaining("cotrolled_substances_list20241212"),
          }),
        ]),
      })
    );
  }
);

test.skipIf(!testDatabaseUrl)(
  "마약 성분이 든 품목은 수량이 없어도 마약 기준이 사전 승인·서류 필요로 판정되고 허가 안내가 나온다",
  async () => {
    const medication = await assessOne("oxycodone");
    expect(medication.rules).toContainEqual(
      expect.objectContaining({
        type: "approval_required",
        targetIngredientIds: expect.arrayContaining(["oxycodone"]),
        status: "APPROVAL_REQUIRED",
        nextAction: narcoticPermit,
        evidence: expect.arrayContaining([
          expect.objectContaining({ locator: expect.stringContaining("13") }),
        ]),
      })
    );
  }
);

test.skipIf(!testDatabaseUrl)(
  "메타돈은 마약 휴대 수입 허가 대상이다(#461에서 판단 보류에서 바뀜)",
  async () => {
    const medication = await assessOne("methadone", 10);
    expect(medication.status).toBe("APPROVAL_REQUIRED");
    expect(medication.nextAction).toBe(narcoticPermit);
    expect(medication.rules).toContainEqual(
      expect.objectContaining({
        type: "approval_required",
        targetIngredientIds: expect.arrayContaining(["methadone"]),
        status: "APPROVAL_REQUIRED",
        nextAction: narcoticPermit,
      })
    );
    expect(medication.rules.map(({ type }) => type)).not.toContain(
      "requires_review"
    );
  }
);

test.skipIf(!testDatabaseUrl)(
  "향정 펜타조신·부프레노르핀은 성분별 휴대 한도(18,000mg·80mg)로 판정하고 넘으면 의사 증명서를 안내한다(#461에서 판단 보류에서 바뀜)",
  async () => {
    const limits: Record<string, [number, number]> = {
      pentazocine: [720, 721],
      buprenorphine: [400, 401],
    };
    for (const [name, [atLimit, over]] of Object.entries(limits)) {
      for (const [quantity, status] of [
        [atLimit, "NO_RESTRICTION_FOUND"],
        [over, "APPROVAL_REQUIRED"],
      ] as const) {
        const { rules } = await assessOne(name, quantity);
        const limit = rules.find(
          (rule) =>
            rule.type === "quantity_limit" &&
            rule.targetIngredientIds.includes(name)
        );
        expect(limit, `${name} ${quantity}`).toMatchObject({
          status,
          nextAction: expect.stringMatching(/\S/),
        });
        expect(rules.map(({ type }) => type)).not.toContain("requires_review");
      }
    }
  }
);
