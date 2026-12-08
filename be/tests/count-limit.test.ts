import request from "supertest";
import { describe, expect, test } from "vitest";
import { historySnapshot } from "../src/dto/assessment-history.dto.js";
import { ruleHandlerFor } from "../src/policies/rule-handlers.js";
import { createTestApp } from "./support/test-app.js";

/**
 * 개수 상한 기준(`count_limit`): 외용제 품목은 표준 사이즈로 1품목 24개 이내면 제한이 없고,
 * 넘으면 수입확인이 필요하다(일본 薬機法 施行規則 第218条の2の4).
 */
const medicationId = "11111111-1111-4111-8111-111111111111";
const evidence = [{ url: "https://example.test/jp", locator: "§1" }];
const countLimit = {
  maxCount: 24,
  dosageForms: ["연고제", "점안제"],
  onExceed: "APPROVAL_REQUIRED",
  requiredProcedure: "IMPORT_CONFIRMATION",
};

function appWith(
  dosageForm: string | null | undefined,
  parameters: unknown = countLimit
) {
  return createTestApp({
    fixture: {
      reviewedOn: "2026-12-06",
      medications: [
        {
          medicationId,
          data: {
            medicationDataVersion: "version-1",
            productName: "가상 연고",
            medicationClass: "OTC",
            maxDaily: null,
            ...(dosageForm !== undefined && { dosageForm }),
            ingredients: [
              {
                ingredientId: "hydrocortisone",
                whoInn: "hydrocortisone",
                amount: "10",
                amountUnit: "mg",
                basisQuantity: "1",
                basisUnit: "g",
              },
            ],
          },
        },
      ],
      regulations: [
        {
          countryCode: "JP",
          rule: {
            id: "jp-external-count",
            type: "count_limit",
            parameters,
            targetType: "ALL",
            targetMedicationClass: null,
            targetIngredientIds: [],
            evidence,
          },
        },
      ],
    },
  });
}

async function assess(
  app: ReturnType<typeof appWith>,
  quantity: number | undefined,
  unit = "개"
) {
  const response = await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [{ medicationId, quantity, unit }],
    })
    .expect(200);
  const [medication] = historySnapshot.parse(response.body).medications;
  return medication;
}

describe("개수 상한 기준(count_limit)", () => {
  test("handler가 등록돼 있고 상한 개수·적용 제형·초과 시 결과를 파라미터로 받는다", () => {
    const handler = ruleHandlerFor("count_limit")!;
    expect(handler).toBeDefined();
    expect(handler.parameterSchema.safeParse(countLimit).success).toBe(true);
    for (const bad of [
      { ...countLimit, maxCount: 0 },
      { ...countLimit, maxCount: 2.5 },
      { ...countLimit, dosageForms: [] },
      { ...countLimit, onExceed: "UNKNOWN" },
      { maxCount: 24, onExceed: "APPROVAL_REQUIRED" },
      { ...countLimit, extra: 1 },
    ]) {
      expect(handler.parameterSchema.safeParse(bad).success).toBe(false);
    }
  });

  test("외용제 24개는 제한 없음이다", async () => {
    const medication = await assess(appWith("연고제"), 24);
    expect(medication.status).toBe("NO_RESTRICTION_FOUND");
    expect(medication.requiredProcedures).toEqual([]);
  });

  test("외용제 25개는 수입확인이 필요하다", async () => {
    const medication = await assess(appWith("연고제"), 25);
    expect(medication.status).toBe("APPROVAL_REQUIRED");
    expect(medication.rules[0].reason).toContain("24");
    expect(
      medication.requiredProcedures.map(({ type }: { type: string }) => type)
    ).toEqual(["IMPORT_CONFIRMATION"]);
  });

  test("같은 품목을 여러 줄로 담아도 개수를 합쳐 비교한다", async () => {
    const response = await request(appWith("점안제"))
      .post("/api/assessments")
      .send({
        destination: "JP",
        medications: [
          { medicationId, quantity: 20, unit: "개" },
          { medicationId, quantity: 5, unit: "개" },
        ],
      })
      .expect(200);
    expect(historySnapshot.parse(response.body).medications[0].status).toBe(
      "APPROVAL_REQUIRED"
    );
  });

  test.each([
    ["제형을 알 수 없음", null],
    ["제형 정보 없음", undefined],
  ])("%s이면 판단 보류다", async (_name, dosageForm) => {
    const medication = await assess(appWith(dosageForm), 3);
    expect(medication.status).toBe("UNKNOWN");
    expect(medication.rules[0].reason).toContain("제형");
  });

  test("외용제가 아닌 제형에는 이 기준을 적용하지 않는다", async () => {
    const medication = await assess(appWith("정제"), 100);
    expect(medication.rules).toEqual([]);
  });

  test("수량이 없거나 단위가 개수 단위가 아니면 판단 보류다", async () => {
    const app = appWith("연고제");
    expect((await assess(app, undefined)).status).toBe("UNKNOWN");
    expect((await assess(app, 3, "g")).status).toBe("UNKNOWN");
  });

  test("개수 단위(countUnit)를 정책이 바꿀 수 있다", async () => {
    const app = appWith("연고제", { ...countLimit, countUnit: "tube" });
    expect((await assess(app, 24, "tube")).status).toBe("NO_RESTRICTION_FOUND");
    expect((await assess(app, 25, "tube")).status).toBe("APPROVAL_REQUIRED");
    expect((await assess(app, 3, "개")).status).toBe("UNKNOWN");
  });
});
