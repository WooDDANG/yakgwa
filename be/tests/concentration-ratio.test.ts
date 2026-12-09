import { Decimal } from "decimal.js";
import request from "supertest";
import { describe, expect, test } from "vitest";
import { historySnapshot } from "../src/dto/assessment-history.dto.js";
import type {
  AssessmentData,
  AssessmentRule,
  MedicationIngredient,
} from "../src/entity/assessment.js";
import { ruleHandlerFor } from "../src/policies/rule-handlers.js";
import { createTestApp } from "./support/test-app.js";

/**
 * 함유 비율 계산(#457): 규칙이 비율의 분자 기준(유리 염기 / 표시 염)과 분모 기준(단위 총중량)을 선언하고,
 * 염 → 유리 염기 환산계수는 정책 데이터(`calculation.freeBaseFactors`)에서 읽는다(D1·D2·D17).
 */
const handler = ruleHandlerFor("concentration_limit")!;

// 환산계수는 정책 데이터다. 아래 "분자량 검산"이 같은 값을 분자량으로 다시 계산한다.
const freeBaseFactors = {
  pseudoephedrine: { hydrochloride: 0.8192, sulfate: 0.7712 },
  ephedrine: { hydrochloride: 0.8192, sulfate: 0.7712 },
  methylephedrine: { hydrochloride: 0.831 },
  phenylpropanolamine: { hydrochloride: 0.8057 },
  "phenylacetic acid": { sodium: 0.861 },
};
const stimulant = (maximum: number) => ({
  maximum,
  onExceed: "APPROVAL_REQUIRED" as const,
  calculation: {
    numerator: "FREE_BASE" as const,
    denominator: "UNIT_TOTAL_WEIGHT" as const,
    freeBaseFactors,
  },
});
const codeine = {
  maximum: 1,
  onExceed: "APPROVAL_REQUIRED" as const,
  calculation: {
    numerator: "LABELED_SALT" as const,
    denominator: "UNIT_TOTAL_WEIGHT" as const,
  },
};

function ingredient(
  whoInn: string,
  amount: string | null,
  saltForm: string | null,
  extra: Partial<MedicationIngredient> = {}
): MedicationIngredient {
  return {
    ingredientId: whoInn,
    whoInn,
    amount,
    amountUnit: "mg",
    basisQuantity: "1",
    basisUnit: "tablet",
    saltForm,
    ...extra,
  };
}

function evaluate(
  parameters: unknown,
  ingredients: MedicationIngredient[],
  unitTotal: AssessmentData["unitTotal"]
) {
  const rule = {
    id: "r",
    type: "concentration_limit",
    parameters,
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetIngredientIds: ingredients.map(({ ingredientId }) => ingredientId),
    evidence: [{ url: "https://example.test", locator: "§1" }],
  } as AssessmentRule;
  const data = { ingredients, rules: [rule], unitTotal } as AssessmentData;
  return handler.evaluate(handler.parameterSchema.parse(parameters), {
    rule,
    data,
    ingredientTotals: [],
    ingredientClassifications: [],
  })!;
}

const tablet = (amount: string): AssessmentData["unitTotal"] => ({
  amount,
  unit: "mg",
});

describe("유리 염기 환산 비율", () => {
  test("액티피드정: 슈도에페드린 60 mg × 0.8192 / 220 mg = 22.3% → 허가 필요", () => {
    const result = evaluate(
      stimulant(10),
      [ingredient("pseudoephedrine", "60", "hydrochloride")],
      tablet("220")
    );
    expect(result.status).toBe("APPROVAL_REQUIRED");
    expect(result.reason).toContain("22.34%");
  });

  test("성분과 염 형태의 대소문자와 앞뒤 공백을 무시해 환산한다", () => {
    const parameters = stimulant(10);
    const result = evaluate(
      {
        ...parameters,
        calculation: {
          ...parameters.calculation,
          freeBaseFactors: { " Ephedrine ": { " Hydrochloride ": 0.8192 } },
        },
      },
      [ingredient(" EPHEDRINE ", "12", " HYDROCHLORIDE ")],
      tablet("100")
    );
    expect(result.status).toBe("NO_RESTRICTION_FOUND");
  });

  test("정규화한 키에 서로 다른 환산계수가 있으면 판단 보류한다", () => {
    const parameters = stimulant(10);
    const result = evaluate(
      {
        ...parameters,
        calculation: {
          ...parameters.calculation,
          freeBaseFactors: {
            ephedrine: { hydrochloride: 0.8192, " Hydrochloride ": 0.9 },
          },
        },
      },
      [ingredient("ephedrine", "12", "hydrochloride")],
      tablet("100")
    );
    expect(result.status).toBe("UNKNOWN");
  });

  test.each([
    // 10%: 정확히 경계는 이하(제외), 넘으면 허가 필요. 22 mg × 0.8192 / 180.224 mg = 10%
    [
      "10% 경계",
      "pseudoephedrine",
      "hydrochloride",
      10,
      "22",
      "180.224",
      false,
    ],
    [
      "10% 바로 위",
      "pseudoephedrine",
      "hydrochloride",
      10,
      "22.001",
      "180.224",
      true,
    ],
    [
      "10% 바로 아래",
      "pseudoephedrine",
      "hydrochloride",
      10,
      "21.999",
      "180.224",
      false,
    ],
    // 50%: PPA 염산염 100 mg × 0.8057 / 161.14 mg = 50%
    [
      "50% 경계",
      "phenylpropanolamine",
      "hydrochloride",
      50,
      "100",
      "161.14",
      false,
    ],
    [
      "50% 바로 위",
      "phenylpropanolamine",
      "hydrochloride",
      50,
      "100.01",
      "161.14",
      true,
    ],
    // 메틸에페드린 10%: 염 기준이면 넘고 유리 염기 기준이면 이하인 사이
    [
      "메틸에페드린 환산 후 이하",
      "methylephedrine",
      "hydrochloride",
      10,
      "12",
      "100",
      false,
    ],
    [
      "메틸에페드린 환산 후 초과",
      "methylephedrine",
      "hydrochloride",
      10,
      "12.1",
      "100",
      true,
    ],
    [
      "페닐초산 나트륨 환산",
      "phenylacetic acid",
      "sodium",
      10,
      "11.62",
      "100",
      true,
    ],
    // 염 형태가 없는 성분은 유리 염기로 보고 1을 곱한다
    ["염 없음", "ephedrine", null, 10, "10", "100", false],
    ["염 형태가 공백", "ephedrine", "  ", 10, "10", "100", false],
    ["염 없음 초과", "ephedrine", null, 10, "10.1", "100", true],
  ])("%s", (_label, whoInn, salt, maximum, amount, total, exceeds) => {
    const result = evaluate(
      stimulant(maximum),
      [ingredient(whoInn, amount, salt)],
      tablet(total)
    );
    expect(result.status).toBe(
      exceeds ? "APPROVAL_REQUIRED" : "NO_RESTRICTION_FOUND"
    );
  });

  test("표시 염 기준에서는 환산하지 않는다: 코데인 1% 경계(D17)", () => {
    const at = evaluate(
      codeine,
      [ingredient("codeine", "10", "phosphate hemihydrate")],
      tablet("1000")
    );
    expect(at.status).toBe("NO_RESTRICTION_FOUND");
    const over = evaluate(
      codeine,
      [ingredient("codeine", "10.01", "phosphate hemihydrate")],
      tablet("1000")
    );
    expect(over.status).toBe("APPROVAL_REQUIRED");
    // 환산했다면 0.7367 배라 이하가 됐을 값이다
    expect(0.7367 * 10.01).toBeLessThan(10);
  });

  test("g 단위 함량과 총중량은 mg으로 맞춰 비교한다", () => {
    const result = evaluate(
      stimulant(10),
      [
        ingredient("pseudoephedrine", "0.06", "hydrochloride", {
          amountUnit: "g",
        }),
      ],
      { amount: "0.22", unit: "g" }
    );
    expect(result.status).toBe("APPROVAL_REQUIRED");
  });

  test("성분을 합산하지 않고 성분별로 따로 비교한다(D2)", () => {
    // 각각 6%라 합치면 12%지만 따로는 10% 이하다
    const result = evaluate(
      stimulant(10),
      [
        ingredient("ephedrine", "6", null),
        ingredient("pseudoephedrine", "6", null),
      ],
      tablet("100")
    );
    expect(result.status).toBe("NO_RESTRICTION_FOUND");
  });

  test("한 성분이라도 넘으면 다른 성분을 몰라도 초과다", () => {
    const result = evaluate(
      stimulant(10),
      [
        ingredient("ephedrine", "20", null),
        ingredient("pseudoephedrine", null, "hydrochloride"),
      ],
      tablet("100")
    );
    expect(result.status).toBe("APPROVAL_REQUIRED");
  });
});

describe("판단 보류", () => {
  const pseudo = [ingredient("pseudoephedrine", "60", "hydrochloride")];

  test("단위 총중량이 없으면 판단 보류다", () => {
    for (const unitTotal of [null, undefined]) {
      const result = evaluate(stimulant(10), pseudo, unitTotal);
      expect(result.status).toBe("UNKNOWN");
      expect(result.reason).toContain("총중량");
    }
  });

  test("액제처럼 분모가 무게가 아니면 판단 보류다", () => {
    const result = evaluate(
      stimulant(10),
      [
        ingredient("pseudoephedrine", "600", "hydrochloride", {
          basisUnit: "mL",
          basisQuantity: "100",
        }),
      ],
      { amount: "100", unit: "mL" }
    );
    expect(result.status).toBe("UNKNOWN");
    expect(result.reason).toContain("무게가 아니라");
  });

  test("총중량이 질량이어도 함량 기준 수량이 질량·부피면 판단 보류다", () => {
    const result = evaluate(
      stimulant(10),
      [ingredient("pseudoephedrine", "6", "hydrochloride", { basisUnit: "g" })],
      tablet("220")
    );
    expect(result.status).toBe("UNKNOWN");
  });

  test.each([
    ["성분 함량 없음", ingredient("pseudoephedrine", null, "hydrochloride")],
    [
      "함량 단위가 질량이 아님",
      ingredient("pseudoephedrine", "60", "hydrochloride", {
        amountUnit: "IU",
      }),
    ],
    ["정책에 없는 염 형태", ingredient("pseudoephedrine", "60", "tartrate")],
    ["정책에 없는 성분의 염", ingredient("ephedrine", "60", "nitrate")],
  ])("%s이면 판단 보류다", (_label, target) => {
    const result = evaluate(stimulant(10), [target], tablet("220"));
    expect(result.status).toBe("UNKNOWN");
  });

  test("총중량이 0이나 음수면 판단 보류다", () => {
    for (const amount of ["0", "-5"]) {
      expect(evaluate(stimulant(10), pseudo, tablet(amount)).status).toBe(
        "UNKNOWN"
      );
    }
  });

  test("대상 성분이 품목에 없으면 판단 보류다", () => {
    const result = evaluate(stimulant(10), [], tablet("220"));
    expect(result.status).toBe("UNKNOWN");
  });
});

describe("파라미터 스키마", () => {
  const parse = (parameters: unknown) =>
    handler.parameterSchema.safeParse(parameters);

  test("calculation이 없는 기존 파라미터는 그대로 통과한다", () => {
    expect(parse({ maximum: 10, onExceed: "APPROVAL_REQUIRED" }).success).toBe(
      true
    );
  });

  test("유리 염기 기준은 환산계수가 필요하고, 표시 염 기준은 환산계수를 받지 않는다", () => {
    expect(
      parse({
        ...stimulant(10),
        calculation: {
          numerator: "FREE_BASE",
          denominator: "UNIT_TOTAL_WEIGHT",
        },
      }).success
    ).toBe(false);
    expect(
      parse({
        maximum: 1,
        onExceed: "APPROVAL_REQUIRED",
        calculation: {
          numerator: "LABELED_SALT",
          denominator: "UNIT_TOTAL_WEIGHT",
          freeBaseFactors,
        },
      }).success
    ).toBe(false);
    expect(parse(stimulant(10)).success).toBe(true);
    expect(parse(codeine).success).toBe(true);
  });

  test.each([0, -0.5, 1.01])("환산계수 %s는 받지 않는다", (factor) => {
    expect(
      parse(
        Object.assign(stimulant(10), {
          calculation: {
            numerator: "FREE_BASE",
            denominator: "UNIT_TOTAL_WEIGHT",
            freeBaseFactors: { pseudoephedrine: { hydrochloride: factor } },
          },
        })
      ).success
    ).toBe(false);
  });

  test("모르는 분모 기준과 모르는 필드는 받지 않는다", () => {
    expect(
      parse({
        ...codeine,
        calculation: { numerator: "LABELED_SALT", denominator: "VOLUME" },
      }).success
    ).toBe(false);
    expect(parse({ ...codeine, extra: 1 }).success).toBe(false);
  });
});

describe("기존 percentage 방식은 바뀌지 않는다", () => {
  const legacy = { maximum: 10, onExceed: "APPROVAL_REQUIRED" as const };

  test("비율을 합쳐 비교하고 모르는 비율이 있으면 판단 보류한다", () => {
    expect(
      evaluate(
        legacy,
        [
          ingredient("ephedrine", "1", null, { percentage: "6" }),
          ingredient("pseudoephedrine", "1", null, { percentage: "6" }),
        ],
        undefined
      ).status
    ).toBe("APPROVAL_REQUIRED");
    expect(
      evaluate(
        legacy,
        [ingredient("ephedrine", "1", null, { percentage: "10" })],
        undefined
      ).status
    ).toBe("NO_RESTRICTION_FOUND");
    expect(
      evaluate(legacy, [ingredient("ephedrine", "1", null)], undefined).status
    ).toBe("UNKNOWN");
  });

  test("단위 총중량이 있어도 calculation이 없으면 percentage만 쓴다", () => {
    expect(
      evaluate(
        legacy,
        [ingredient("ephedrine", "90", null, { percentage: "5" })],
        tablet("100")
      ).status
    ).toBe("NO_RESTRICTION_FOUND");
  });
});

describe("환산계수 분자량 검산", () => {
  // IUPAC 표준 원자량
  const atom = {
    C: 12.011,
    H: 1.008,
    N: 14.007,
    O: 15.999,
    S: 32.06,
    Na: 22.99,
    Cl: 35.45,
  };
  const weight = (formula: Partial<Record<keyof typeof atom, number>>) =>
    Object.entries(formula).reduce(
      (sum, [element, count]) =>
        sum + atom[element as keyof typeof atom] * count!,
      0
    );
  const hcl = { H: 1, Cl: 1 };
  const add = (...parts: Partial<Record<keyof typeof atom, number>>[]) => {
    const total: Partial<Record<keyof typeof atom, number>> = {};
    for (const part of parts)
      for (const [element, count] of Object.entries(part))
        total[element as keyof typeof atom] =
          (total[element as keyof typeof atom] ?? 0) + count;
    return total;
  };
  const ephedrineBase = { C: 10, H: 15, N: 1, O: 1 };
  const methylephedrineBase = { C: 11, H: 17, N: 1, O: 1 };
  const ppaBase = { C: 9, H: 13, N: 1, O: 1 };

  test.each([
    ["슈도에페드린 염산염", ephedrineBase, add(ephedrineBase, hcl), 0.8192],
    ["에페드린 염산염", ephedrineBase, add(ephedrineBase, hcl), 0.8192],
    [
      "에페드린 황산염",
      add(ephedrineBase, ephedrineBase),
      add(ephedrineBase, ephedrineBase, { H: 2, S: 1, O: 4 }),
      0.7712,
    ],
    [
      "메틸에페드린 염산염",
      methylephedrineBase,
      add(methylephedrineBase, hcl),
      0.831,
    ],
    ["페닐프로판올아민 염산염", ppaBase, add(ppaBase, hcl), 0.8057],
    // 페닐초산(C8H8O2)의 나트륨염: H 하나를 Na로 바꾼다
    [
      "페닐아세트산나트륨",
      { C: 8, H: 8, O: 2 },
      { C: 8, H: 7, O: 2, Na: 1 },
      0.861,
    ],
  ])("%s 환산계수 %s는 분자량 비와 같다", (_label, base, salt, factor) => {
    const computed = new Decimal(weight(base)).div(weight(salt)).toNumber();
    expect(computed).toBeCloseTo(factor, 3);
  });

  test("테스트가 쓰는 환산계수 표가 위 검산 대상과 같다", () => {
    expect(freeBaseFactors.pseudoephedrine.hydrochloride).toBe(0.8192);
    expect(freeBaseFactors.methylephedrine.hydrochloride).toBe(0.831);
    expect(freeBaseFactors.phenylpropanolamine.hydrochloride).toBe(0.8057);
    expect(freeBaseFactors["phenylacetic acid"].sodium).toBe(0.861);
  });
});

/**
 * 판정 API까지 이어서 확인한다. 문서 정답 세트(`jp_carry_golden.json`)의 G03·G04·G07과 같은 입력이다.
 * 단, G04의 문서 기대값 27.27%는 염 무게 기준이고 이 이슈는 유리 염기 기준(22.3%)이라 판정(허가 필요)만 같다.
 */
describe("판정 API 예시", () => {
  const medicationId = "11111111-1111-4111-8111-111111111111";
  const rule = (id: string, ingredient: string, parameters: unknown) => ({
    countryCode: "JP",
    rule: {
      id,
      type: "concentration_limit",
      parameters,
      targetType: "INGREDIENTS" as const,
      targetMedicationClass: null,
      targetIngredientIds: [ingredient],
      evidence: [{ url: "https://example.test/jp", locator: "§1" }],
    },
  });

  async function assess(
    ingredients: MedicationIngredient[],
    unitTotal: AssessmentData["unitTotal"]
  ) {
    const app = createTestApp({
      fixture: {
        reviewedOn: "2026-12-06",
        medications: [
          {
            medicationId,
            data: {
              medicationDataVersion: "version-1",
              productName: "가상정",
              medicationClass: "OTC",
              maxDaily: null,
              unitTotal,
              ingredients,
            },
          },
        ],
        regulations: [
          rule("jp-pseudoephedrine", "pseudoephedrine", stimulant(10)),
          rule("jp-dihydrocodeine", "dihydrocodeine", codeine),
        ],
      },
    });
    const response = await request(app)
      .post("/api/assessments")
      .send({
        destination: "JP",
        medications: [{ medicationId, quantity: 10, unit: "tablet" }],
      })
      .expect(200);
    return historySnapshot.parse(response.body).medications[0];
  }

  test("G04 액티피드정은 허가 필요다", async () => {
    const medication = await assess(
      [ingredient("pseudoephedrine", "60", "hydrochloride")],
      tablet("220")
    );
    expect(medication.status).toBe("APPROVAL_REQUIRED");
  });

  test("G07 코데농정은 디히드로코데인 5 mg / 350 mg = 1.43%라 허가 필요다", async () => {
    const medication = await assess(
      [ingredient("dihydrocodeine", "5", "bitartrate")],
      tablet("350")
    );
    expect(medication.status).toBe("APPROVAL_REQUIRED");
  });

  test("G03 타이레놀콜드-에스정은 함량과 총중량이 없어 판단 보류다", async () => {
    const medication = await assess(
      [ingredient("pseudoephedrine", null, "hydrochloride")],
      null
    );
    expect(medication.status).toBe("UNKNOWN");
  });
});
