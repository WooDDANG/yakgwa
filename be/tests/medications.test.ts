import { assessmentBatch } from "./support/assessment-batch.js";
import request from "supertest";
import { expect, test } from "vitest";
import { assessmentResult } from "../src/dto/assessment.dto.js";
import { searchResult } from "../src/dto/medication-search.dto.js";
import { createApp } from "../src/app.js";

const dependencies = {
  internalToken: "test-token",
  checkConnections: async () => ({
    mysql: "ok" as const,
    harness: "ok" as const,
  }),
};

test("검색에서 선택한 품목을 고정된 정책 버전의 근거와 함께 판정한다", async () => {
  const medicationId = "11111111-1111-4111-8111-111111111111";
  const evidence = {
    url: "https://example.test/regulation",
    locator: "제1조",
  };
  const app = createApp({
    ...dependencies,
    searchMedications: async () => [
      {
        medicationId,
        productName: "가상 정제",
        manufacturer: null,
        dosageForm: "정제",
        category: "가상 분류",
        imageUrl: "https://example.test/pill.png",
        strengths: [],
      },
      {
        medicationId: "22222222-2222-4222-8222-222222222222",
        productName: "이미지 없는 가상 정제",
        manufacturer: null,
        dosageForm: null,
        category: null,
        imageUrl: null,
        strengths: [],
      },
    ],
    loadAssessments: async (ids) =>
      assessmentBatch(
        new Map(
          ids.map((id) => [
            id,
            {
              policyVersion: "release-1",
              policyCommitSha: "a".repeat(40),
              medicationDataVersion: "medication-version-1",
              reviewedOn: "2026-12-04",
              productName: "가상 정제",
              medicationClass: "OTC",
              destinationClass: "UNREVIEWED",
              ingredients: [
                {
                  ingredientId: "sample",
                  whoInn: "sample",
                  amount: "30",
                  amountUnit: "mg",
                  basisQuantity: "1",
                  basisUnit: "tablet",
                },
              ],
              rules: [
                {
                  id: "test-prohibition",
                  type: "prohibited",
                  parameters: {},
                  targetType: "ALL",
                  targetMedicationClass: null,
                  targetIngredientIds: [],
                  evidence: [evidence],
                },
              ],
            },
          ])
        )
      ),
  });
  const search = await request(app).get("/api/medications?q=test").expect(200);
  const parsed = searchResult.parse(search.body);
  expect(parsed).toEqual(search.body);
  expect(parsed.medications.map(({ category }) => category)).toEqual([
    "가상 분류",
    null,
  ]);
  expect(
    search.body.medications.map(
      (item: { imageUrl: string | null }) => item.imageUrl
    )
  ).toEqual(["https://example.test/pill.png", null]);
  const assessment = await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [
        {
          medicationId: search.body.medications[0].medicationId,
          quantity: 6,
          unit: `${" ".repeat(32)}tablet `,
        },
      ],
    })
    .expect(200);
  expect(assessmentResult.parse(assessment.body)).toEqual(assessment.body);
  expect(assessment.body).toMatchObject({
    policyVersion: "release-1",
    policyCommitSha: "a".repeat(40),
    medicationDataVersion: "medication-version-1",
    reviewedOn: "2026-12-04",
    medications: [
      { medicationId, status: "PROHIBITED", rules: [{ evidence: [evidence] }] },
    ],
    ingredientTotals: [{ whoInn: "sample", amount: "180", unit: "mg" }],
  });
});

test("의약품 검색은 입력을 검증하고 일치하는 품목이 없으면 빈 목록을 반환한다", async () => {
  const app = createApp({
    ...dependencies,
    searchMedications: async (query) => {
      expect(query).toBe("가상 정제");
      return [];
    },
  });

  await request(app).get("/api/medications").expect(400);
  await request(app).get("/api/medications?q=a&q=b").expect(400);
  await request(app).get("/api/medications").query({ q: " " }).expect(400);
  await request(app)
    .get("/api/medications")
    .query({ q: `${" ".repeat(100)}가상 정제 ` })
    .expect(200, { medications: [] });
});

test("정책 버전을 사용할 수 없으면 503을 반환하고 내부 점검에 상태를 표시한다", async () => {
  const app = createApp({
    ...dependencies,
    checkPolicyRelease: async () => ({ status: "mismatch" }),
  });

  await request(app).get("/api/medications?q=test").expect(503, {
    code: "POLICY_RELEASE_UNAVAILABLE",
  });
  await request(app).get("/internal/health/policy-release").expect(401);
  await request(app)
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect(503, { status: "mismatch" });
});

test("지원 목적지는 정책 버전에서 읽고 사용할 수 없으면 503을 반환한다", async () => {
  const app = createApp({
    ...dependencies,
    listDestinations: async () => ["JP"],
  });
  await request(app)
    .get("/api/countries")
    .expect(200, {
      origin: { code: "KR", code3: "KOR", name: "대한민국" },
      destinations: [{ code: "JP", code3: "JPN", name: "일본" }],
    });
  await request(createApp(dependencies)).get("/api/countries").expect(503, {
    code: "POLICY_RELEASE_UNAVAILABLE",
  });
});

test("같은 성분의 확인된 소계가 상한을 넘으면 수량 누락과 환산 불가 단위가 있어도 판정한다", async () => {
  const ids = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
  ];
  const app = createApp({
    ...dependencies,
    loadAssessments: async (ids) =>
      assessmentBatch(
        new Map(
          ids.map((medicationId) => [
            medicationId,
            {
              policyVersion: "release-1",
              policyCommitSha: "a".repeat(40),
              medicationDataVersion: medicationId,
              reviewedOn: "2026-12-04",
              productName: "가상 정제",
              medicationClass: "OTC",
              destinationClass: "UNREVIEWED",
              ingredients: [
                {
                  ingredientId: "sample",
                  whoInn: "sample",
                  amount:
                    medicationId === ids[3]
                      ? "5"
                      : medicationId === ids[1]
                        ? "0.03"
                        : "30",
                  amountUnit:
                    medicationId === ids[3]
                      ? "IU"
                      : medicationId === ids[1]
                        ? "g"
                        : "mg",
                  basisQuantity: "1",
                  basisUnit: "tablet",
                },
              ],
              rules: [
                {
                  id: "sample-limit",
                  type: "quantity_limit",
                  parameters: {
                    maximum: "80",
                    unit: "mg",
                    onExceed: "APPROVAL_REQUIRED",
                  },
                  targetType: "INGREDIENTS",
                  targetMedicationClass: null,
                  targetIngredientIds: ["sample"],
                  evidence: [
                    {
                      url: "https://example.test/regulation",
                      locator: "제1조",
                    },
                  ],
                },
              ],
            },
          ])
        )
      ),
  });

  const { body } = await request(app)
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [
        { medicationId: ids[0], quantity: 2, unit: "tablet" },
        { medicationId: ids[1], quantity: 1, unit: "tablet" },
        { medicationId: ids[2] },
        { medicationId: ids[3], quantity: 1, unit: "tablet" },
      ],
    })
    .expect(200);
  expect(body).toMatchObject({
    counts: { APPROVAL_REQUIRED: 4 },
    medications: ids.map((medicationId) => ({
      medicationId,
      status: "APPROVAL_REQUIRED",
      displayLabel: "사전 승인·서류 필요",
    })),
    ingredientDecisions: [
      {
        ruleId: "sample-limit",
        whoInn: "sample",
        status: "APPROVAL_REQUIRED",
        maximum: "80",
        knownSubtotal: "90",
        contributions: expect.arrayContaining([
          { medicationId: ids[3], amount: "5", unit: "IU" },
        ]),
      },
    ],
    ingredientTotals: [
      {
        whoInn: "sample",
        unit: "mg",
        amount: null,
        knownSubtotal: "90",
        contributions: [
          { medicationId: ids[0], amount: "60" },
          { medicationId: ids[1], amount: "30" },
          { medicationId: ids[2], amount: null },
          { medicationId: ids[3], amount: "5", unit: "IU" },
        ],
      },
    ],
  });
});

test("의약품 상세에는 같은 정책 버전의 반입 요약과 공식 출처가 표시된다", async () => {
  const medicationId = "11111111-1111-4111-8111-111111111111";
  const app = createApp({
    ...dependencies,
    loadMedicationDetail: async (id) =>
      id === medicationId
        ? {
            medicationId,
            policyVersion: "release-1",
            reviewedOn: "2026-12-04",
            disclaimer: "가상 기준 참고 정보",
            productName: "가상 정제",
            manufacturer: null,
            dosageForm: "정제",
            category: null,
            imageUrl: null,
            medicationClass: "OTC",
            destinationClass: "UNREVIEWED",
            approvedDosage: null,
            strengths: [],
            countrySummaries: {
              noRestrictionOrConditional: [],
              restricted: [
                {
                  countryCode: "JP",
                  countryName: "일본",
                  status: "PROHIBITED",
                  displayLabel: "반입 금지",
                  reason: "반입 금지 기준에 해당합니다.",
                  conditions: [],
                  evidence: [
                    {
                      url: "https://example.test/regulation",
                      locator: "제1조",
                    },
                  ],
                },
              ],
              undetermined: [],
            },
            recentUpdates: [
              {
                updatedAt: "2026-12-04",
                countryCode: "JP",
                summary: "반입 금지 기준에 해당합니다.",
                sourceAuthority: "가상 출처",
                sourceUrl: "https://example.test/regulation",
              },
            ],
          }
        : "medication_not_found",
  });
  const { body } = await request(app)
    .get(`/api/medications/${medicationId}`)
    .expect(200);
  expect(body).toMatchObject({
    medicationId,
    countrySummaries: {
      restricted: [{ countryCode: "JP", status: "PROHIBITED" }],
    },
    recentUpdates: [{ sourceUrl: "https://example.test/regulation" }],
  });
  await request(app).get("/api/medications/not-a-uuid").expect(400);
  await request(app)
    .get("/api/medications/22222222-2222-4222-8222-222222222222")
    .expect(404);
  await request(createApp(dependencies))
    .get(`/api/medications/${medicationId}`)
    .expect(503);
});
