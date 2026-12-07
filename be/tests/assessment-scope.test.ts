import request from "supertest";
import { expect, test } from "vitest";
import { historySnapshot } from "../src/dto/assessment-history.dto.js";
import { storedAssessmentSnapshot } from "../src/entity/assessment-history.js";
import type { PolicyFixture } from "./support/policy-catalog.js";
import { createTestApp } from "./support/test-app.js";

/** 판정 결과에 목적지의 적용 범위(본인 사용, 직접 휴대, 입국 시점)를 담는다(#256). */
const medicationId = "11111111-1111-4111-8111-111111111111";

const fixture: PolicyFixture = {
  reviewedOn: "2026-12-06",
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
  regulations: [],
};

async function assess(destination: string) {
  const response = await request(createTestApp({ fixture }))
    .post("/api/assessments")
    .send({ destination, medications: [{ medicationId }] })
    .expect(200);
  return historySnapshot.parse(response.body);
}

test("일본 판정 결과는 본인 사용·직접 휴대·일본 입국 시점만 다룬다고 알린다", async () => {
  const { scope } = await assess("JP");
  expect(scope.included).toEqual([
    "본인이 쓸 약",
    "본인이 직접 휴대",
    "일본 입국 시점",
  ]);
  expect(scope.excluded).toContain("국제우편");
  expect(scope.excluded).toContain("대리 운반");
  // 지원하지 않는 반입 방식을 쓸 여행자에게 할 일을 알린다.
  expect(scope.excluded).toContain("일본 당국의 공식 안내를 확인하세요");
});

test("범위를 조사하지 않은 목적지는 나라 이름 대신 목적지라고 쓴다", async () => {
  const { scope } = await assess("US");
  expect(scope.included).toContain("목적지 입국 시점");
  expect(scope.excluded).toContain("목적지 당국의 공식 안내");
});

test("적용 범위가 생기기 전에 저장된 조회 기록도 읽는다", async () => {
  const { scope, ...stored } = await assess("JP");
  expect(scope).toBeDefined();
  expect(storedAssessmentSnapshot.parse(stored)).not.toHaveProperty("scope");
});
