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
const methadoneInquiry =
  "치료 목적에 따라 반입 금지 또는 사전 허가 대상이므로 마약취체부에 문의하세요.";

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
  "메타돈은 판단 보류이고 마약취체부 문의 안내가 나온다",
  async () => {
    const medication = await assessOne("methadone", 10);
    expect(medication.status).toBe("UNKNOWN");
    expect(medication.nextAction).toBe(methadoneInquiry);
    expect(medication.rules).toContainEqual(
      expect.objectContaining({
        type: "requires_review",
        targetIngredientIds: ["methadone"],
        status: "UNKNOWN",
        nextAction: methadoneInquiry,
      })
    );
  }
);

test.skipIf(!testDatabaseUrl)(
  "한도를 조사하지 않은 향정 펜타조신·부프레노르핀은 판단 보류이고 기준별 다음 행동이 나온다",
  async () => {
    for (const name of ["pentazocine", "buprenorphine"]) {
      const medication = await assessOne(name, 10);
      expect(medication.status).toBe("UNKNOWN");
      expect(medication.rules).toContainEqual(
        expect.objectContaining({
          type: "requires_review",
          targetIngredientIds: expect.arrayContaining([name]),
          status: "UNKNOWN",
          nextAction: expect.stringMatching(/\S/),
        })
      );
    }
  }
);
