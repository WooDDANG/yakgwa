import request from "supertest";
import { expect, test } from "vitest";
import { historySnapshot } from "../src/dto/assessment-history.dto.js";
import type { CountryCoverage } from "../src/entity/coverage.js";
import type { PolicyFixture } from "./support/policy-catalog.js";
import { createTestApp } from "./support/test-app.js";

/** 정책 버전의 나라·영역별 coverage를 판정 결과에 판정 한계로 담는다(#285). */
const medicationId = "11111111-1111-4111-8111-111111111111";

const fixture = (coverage: PolicyFixture["coverage"]): PolicyFixture => ({
  reviewedOn: "2026-12-06",
  coverage,
  medications: [
    {
      medicationId,
      data: {
        productName: "가상 해열제정",
        medicationClass: "OTC",
        maxDaily: null,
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
      },
    },
  ],
  regulations: [
    {
      countryCode: "JP",
      rule: {
        id: "jp-all",
        type: "no_restriction_found",
        parameters: {},
        targetType: "ALL",
        targetMedicationClass: null,
        targetIngredientIds: [],
        evidence: [{ url: "https://example.test/jp", locator: "§1" }],
      },
    },
  ],
});

async function assess(coverage: PolicyFixture["coverage"]) {
  const app = createTestApp({ fixture: fixture(coverage) });
  const response = await request(app)
    .post("/api/assessments")
    .send({ destination: "JP", medications: [{ medicationId }] })
    .expect(200);
  return historySnapshot.parse(response.body);
}

const reviewed: CountryCoverage = {
  CUSTOMS: "REVIEWED",
  PHARMACEUTICAL: "REVIEWED",
  CONTROLLED_SUBSTANCE: "REVIEWED",
};

test("검토하지 않은 영역이 있으면 제한 미발견이어도 결과가 전체 허용을 암시하지 않는다", async () => {
  const result = await assess({
    JP: { ...reviewed, CUSTOMS: "PARTIAL", CONTROLLED_SUBSTANCE: "STALE" },
  });
  expect(result.medications[0].status).toBe("NO_RESTRICTION_FOUND");
  expect(result.coverage.complete).toBe(false);
  expect(result.coverage.areas).toEqual([
    {
      area: "CUSTOMS",
      status: "PARTIAL",
      limitation: expect.stringContaining("허용된다는 뜻은 아닙니다"),
    },
    { area: "PHARMACEUTICAL", status: "REVIEWED", limitation: null },
    {
      area: "CONTROLLED_SUBSTANCE",
      status: "STALE",
      limitation: expect.stringContaining("최신이 아닐 수 있습니다"),
    },
  ]);
});

test("모든 영역을 검토한 목적지만 coverage가 완전하고 판정 한계가 없다", async () => {
  const result = await assess({ JP: reviewed });
  expect(result.coverage).toEqual({
    complete: true,
    areas: [
      { area: "CUSTOMS", status: "REVIEWED", limitation: null },
      { area: "PHARMACEUTICAL", status: "REVIEWED", limitation: null },
      { area: "CONTROLLED_SUBSTANCE", status: "REVIEWED", limitation: null },
    ],
  });
});

test("정책 버전에 적지 않은 목적지·영역은 검토하지 않은 것(UNSUPPORTED)으로 본다", async () => {
  const unsupported = {
    status: "UNSUPPORTED",
    limitation: expect.stringContaining("검토하지 않았습니다"),
  };
  const absent = await assess({});
  expect(absent.coverage).toEqual({
    complete: false,
    areas: [
      { area: "CUSTOMS", ...unsupported },
      { area: "PHARMACEUTICAL", ...unsupported },
      { area: "CONTROLLED_SUBSTANCE", ...unsupported },
    ],
  });

  const partial = await assess({ JP: { CUSTOMS: "REVIEWED" } });
  expect(partial.coverage).toEqual({
    complete: false,
    areas: [
      { area: "CUSTOMS", status: "REVIEWED", limitation: null },
      { area: "PHARMACEUTICAL", ...unsupported },
      { area: "CONTROLLED_SUBSTANCE", ...unsupported },
    ],
  });
});
