import request from "supertest";
import { describe, expect, test } from "vitest";
import { historySnapshot } from "../src/dto/assessment-history.dto.js";
import { ruleHandlerFor } from "../src/policies/rule-handlers.js";
import { createTestApp } from "./support/test-app.js";

/**
 * 일본 확정 규칙 교체(#461)가 쓰는 규칙 파라미터. 허가·확인증이 필요한 규칙이 필요 절차(D20)를 선언하고
 * (`approval_required`·`concentration_limit`의 `requiredProcedure`), 며칠분 기준이 외용제처럼 다른 기준이
 * 맡는 제형을 빼 둘 수 있다(`days_supply_limit`의 `excludedDosageForms`).
 */
const medicationId = "11111111-1111-4111-8111-111111111111";
const evidence = [{ url: "https://example.test/jp", locator: "§1" }];

function appWith(
  rule: { id: string; type: string; parameters: unknown } & Record<
    string,
    unknown
  >,
  data: Record<string, unknown> = {}
) {
  return createTestApp({
    fixture: {
      reviewedOn: "2026-12-06",
      medications: [
        {
          medicationId,
          data: {
            medicationDataVersion: "version-1",
            productName: "가상 약",
            medicationClass: "OTC",
            maxDaily: { quantity: "1", unit: "tablet" },
            dosageForm: "tablet",
            unitTotal: { amount: "100", unit: "mg" },
            ingredients: [
              {
                ingredientId: "codeine",
                whoInn: "codeine",
                amount: "5",
                amountUnit: "mg",
                basisQuantity: "1",
                basisUnit: "tablet",
              },
            ],
            ...data,
          },
        },
      ],
      regulations: [
        {
          countryCode: "JP",
          rule: {
            targetType: "ALL",
            targetMedicationClass: null,
            targetIngredientIds: [],
            evidence,
            ...rule,
          },
        },
      ],
    },
  });
}

async function assess(app: ReturnType<typeof appWith>, quantity = 10) {
  const response = await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [{ medicationId, quantity, unit: "tablet" }],
    })
    .expect(200);
  return historySnapshot.parse(response.body).medications[0];
}

const procedures = (medication: { requiredProcedures: { type: string }[] }) =>
  medication.requiredProcedures.map(({ type }) => type);

describe("approval_required의 필요 절차", () => {
  const handler = ruleHandlerFor("approval_required")!;

  test("필요 절차를 선언할 수 있고 모르는 절차나 다른 필드는 거부한다", () => {
    expect(handler.parameterSchema.safeParse({}).success).toBe(true);
    expect(
      handler.parameterSchema.safeParse({
        requiredProcedure: "NARCOTICS_IMPORT_PERMIT",
      }).success
    ).toBe(true);
    expect(
      handler.parameterSchema.safeParse({ requiredProcedure: "PERMIT" }).success
    ).toBe(false);
    expect(handler.parameterSchema.safeParse({ extra: 1 }).success).toBe(false);
  });

  test("선언한 절차가 판정의 필요 절차로 나온다", async () => {
    const medication = await assess(
      appWith({
        id: "jp-narcotics",
        type: "approval_required",
        parameters: { requiredProcedure: "NARCOTICS_IMPORT_PERMIT" },
      })
    );
    expect(medication.status).toBe("APPROVAL_REQUIRED");
    expect(procedures(medication)).toEqual(["NARCOTICS_IMPORT_PERMIT"]);
  });

  test("절차를 선언하지 않으면 필요 절차가 없다", async () => {
    const medication = await assess(
      appWith({ id: "jp-narcotics", type: "approval_required", parameters: {} })
    );
    expect(procedures(medication)).toEqual([]);
  });
});

describe("concentration_limit의 필요 절차", () => {
  const parameters = {
    maximum: 1,
    onExceed: "APPROVAL_REQUIRED",
    requiredProcedure: "NARCOTICS_IMPORT_PERMIT",
    calculation: {
      numerator: "LABELED_SALT",
      denominator: "UNIT_TOTAL_WEIGHT",
    },
  };
  const rule = {
    id: "jp-codeine",
    type: "concentration_limit",
    parameters,
    targetType: "INGREDIENTS",
    targetIngredientIds: ["codeine"],
  };

  test("파라미터 스키마가 필요 절차를 받는다", () => {
    const handler = ruleHandlerFor("concentration_limit")!;
    expect(handler.parameterSchema.safeParse(parameters).success).toBe(true);
    expect(
      handler.parameterSchema.safeParse({
        ...parameters,
        requiredProcedure: "PERMIT",
      }).success
    ).toBe(false);
  });

  test("기준을 넘을 때만 필요 절차가 나온다", async () => {
    // 5mg / 100mg = 5%
    const over = await assess(appWith(rule));
    expect(over.status).toBe("APPROVAL_REQUIRED");
    expect(procedures(over)).toEqual(["NARCOTICS_IMPORT_PERMIT"]);
    // 0.5mg / 100mg = 0.5%
    const under = await assess(
      appWith(rule, {
        ingredients: [
          {
            ingredientId: "codeine",
            whoInn: "codeine",
            amount: "0.5",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      })
    );
    expect(under.status).toBe("NO_RESTRICTION_FOUND");
    expect(procedures(under)).toEqual([]);
  });
});

describe("days_supply_limit의 제외 제형", () => {
  const parameters = {
    maxDays: 60,
    doseSource: "APPROVED_MAX",
    onExceed: "APPROVAL_REQUIRED",
    requiredProcedure: "IMPORT_CONFIRMATION",
    excludedDosageForms: ["topical", "patch"],
  };
  const rule = {
    id: "jp-days-supply-other",
    type: "days_supply_limit",
    parameters,
  };

  test("파라미터 스키마가 제외 제형을 받고 빈 목록은 거부한다", () => {
    const handler = ruleHandlerFor("days_supply_limit")!;
    expect(handler.parameterSchema.safeParse(parameters).success).toBe(true);
    expect(
      handler.parameterSchema.safeParse({
        ...parameters,
        excludedDosageForms: [],
      }).success
    ).toBe(false);
  });

  test("제외 제형의 품목에는 이 기준을 적용하지 않는다", async () => {
    const medication = await assess(
      appWith(rule, { dosageForm: "topical", maxDaily: null }),
      500
    );
    expect(medication.rules).toEqual([]);
  });

  test("제외 제형이 아니면 며칠분을 계산하고, 제형을 몰라도 적용한다", async () => {
    expect((await assess(appWith(rule), 61)).status).toBe("APPROVAL_REQUIRED");
    expect((await assess(appWith(rule), 60)).status).toBe(
      "NO_RESTRICTION_FOUND"
    );
    const unknownForm = await assess(appWith(rule, { dosageForm: null }), 61);
    expect(unknownForm.status).toBe("APPROVAL_REQUIRED");
  });
});

describe("days_supply_limit의 제외 성분", () => {
  const rule = {
    id: "jp-days-supply-prescription",
    type: "days_supply_limit",
    parameters: {
      maxDays: 30,
      doseSource: "APPROVED_MAX",
      onExceed: "APPROVAL_REQUIRED",
      requiredProcedure: "IMPORT_CONFIRMATION",
      excludedIngredients: ["codeine"],
    },
  };

  test("파라미터 스키마가 제외 성분을 받고 빈 목록은 거부한다", () => {
    const handler = ruleHandlerFor("days_supply_limit")!;
    expect(handler.parameterSchema.safeParse(rule.parameters).success).toBe(
      true
    );
    expect(
      handler.parameterSchema.safeParse({
        ...rule.parameters,
        excludedIngredients: [],
      }).success
    ).toBe(false);
  });

  test("제외 성분이 든 품목에는 이 기준을 적용하지 않는다(허가를 받으면 수입확인증이 필요 없다)", async () => {
    const medication = await assess(appWith(rule), 500);
    expect(medication.rules).toEqual([]);
  });

  test("제외 성분이 없는 품목에는 그대로 적용한다", async () => {
    const medication = await assess(
      appWith(rule, {
        ingredients: [
          {
            ingredientId: "paracetamol",
            whoInn: "paracetamol",
            amount: "500",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      }),
      31
    );
    expect(medication.status).toBe("APPROVAL_REQUIRED");
  });
});
