import request from "supertest";
import { describe, expect, test } from "vitest";
import type { AssessmentRule } from "../src/entity/assessment.js";
import type { IngredientClassificationList } from "../src/entity/ingredient-classification.js";
import {
  screenCatalogMedication,
  toAssessmentData,
  type CatalogIngredient,
  type CatalogMedication,
} from "../src/policies/catalog-assessment.js";
import {
  inMemoryPolicyCatalog,
  inMemoryPolicyRepository,
  type PolicyFixture,
} from "./support/policy-catalog.js";
import { createTestApp } from "./support/test-app.js";

const linked = new Set(["M-LISTED"]);
const classifications: IngredientClassificationList = {
  oxycodone: { code: "N", schedule: null, basis: [] },
};

const ingredient = (
  overrides: Partial<CatalogIngredient> = {}
): CatalogIngredient => ({
  materialCode: "M-PLAIN",
  nameEnMethod: "single_ingredient",
  nameEn: "plainium",
  baseNameEn: "plainium",
  saltSuffixEn: null,
  amount: "500",
  unit: "mg",
  ...overrides,
});

const medication = (
  overrides: Partial<CatalogMedication> = {}
): CatalogMedication => ({
  medicationId: "m",
  entryId: "e",
  productName: "가상약",
  narcoticKind: null,
  medicationClass: "OTC",
  dosageForm: "정제",
  dosageFormClass: "tablet",
  unitTotal: { amount: "600", unit: "mg", method: "unit_with_weight" },
  maxDailyUnits: "8",
  ingredients: [ingredient()],
  ...overrides,
});

const listed = ingredient({
  materialCode: "M-LISTED",
  nameEn: "Oxycodone",
  baseNameEn: "oxycodone",
  saltSuffixEn: "hydrochloride",
  amount: "20",
});

describe("정책 밖 카탈로그 품목 분류", () => {
  test("일본 목록에 이어지는 성분이 있으면 마약류여도 규정 엔진이 판정한다", () => {
    expect(
      screenCatalogMedication(
        medication({ narcoticKind: "마약", ingredients: [listed] }),
        linked
      )
    ).toBe("ENGINE");
  });

  test.each(["마약", "향정", "한외마약"])(
    "%s이고 일본 목록에 없으면 불가다",
    (narcoticKind) => {
      expect(
        screenCatalogMedication(medication({ narcoticKind }), linked)
      ).toBe("KOREAN_NARCOTIC");
    }
  );

  test("영문명을 못 정한 성분이 있거나 성분이 없으면 보류다", () => {
    expect(
      screenCatalogMedication(
        medication({
          ingredients: [ingredient({ nameEnMethod: "unresolved" })],
        }),
        linked
      )
    ).toBe("UNKNOWN_INGREDIENT");
    expect(
      screenCatalogMedication(medication({ ingredients: [] }), linked)
    ).toBe("UNKNOWN_INGREDIENT");
  });

  test("성분을 모두 알고 목록에 걸리는 게 없을 때만 통과다", () => {
    expect(screenCatalogMedication(medication(), linked)).toBe("CLEAR");
    expect(
      screenCatalogMedication(medication({ narcoticKind: "의약품" }), linked)
    ).toBe("CLEAR");
  });
});

describe("판정 입력 변환", () => {
  test("정제는 1정 기준 함량과 1일 최대 정수, 단위 총중량을 담는다", () => {
    const data = toAssessmentData(
      medication({ ingredients: [listed] }),
      "JP",
      linked,
      classifications
    );
    expect(data).toMatchObject({
      medicationDataVersion: "e",
      dosageForm: "tablet",
      maxDaily: { quantity: "8", unit: "tablet" },
      unitTotal: { amount: "600", unit: "mg" },
      destinationClass: "UNREVIEWED",
      ingredients: [
        {
          ingredientId: "oxycodone",
          whoInn: "oxycodone",
          amount: "20",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
          saltForm: "hydrochloride",
        },
      ],
    });
  });

  test("한국 전문의약품·마약류는 일본 처방약 범주로, 일반의약품은 미검토로 둔다", () => {
    const classOf = (overrides: Partial<CatalogMedication>) =>
      toAssessmentData(medication(overrides), "JP", linked, classifications)
        .destinationClass;
    expect(classOf({ medicationClass: "PRESCRIPTION" })).toBe(
      "PRESCRIPTION_CATEGORY"
    );
    expect(classOf({ narcoticKind: "향정" })).toBe("PRESCRIPTION_CATEGORY");
    expect(classOf({})).toBe("UNREVIEWED");
  });

  test("액제는 단위 총량당 함량이며 단위 총중량·1일 최대량을 비운다", () => {
    const data = toAssessmentData(
      medication({
        dosageFormClass: "oral_liquid",
        unitTotal: { amount: "100", unit: "mL", method: "per_quantity" },
        ingredients: [listed],
      }),
      "JP",
      linked,
      classifications
    );
    expect(data.unitTotal).toBeNull();
    expect(data.maxDaily).toBeNull();
    expect(data.dosageForm).toBe("oral_liquid");
    expect(data.ingredients[0]).toMatchObject({
      basisQuantity: "100",
      basisUnit: "mL",
    });
  });

  test("일본 목록에 이어진 성분인데 이름이 분류 목록 키와 다르면 분류 불가로 둔다", () => {
    const data = toAssessmentData(
      medication({
        ingredients: [
          listed,
          ingredient({ materialCode: "M-X", nameEn: null, baseNameEn: null }),
        ],
      }),
      "JP",
      new Set(["M-LISTED", "M-X"]),
      classifications
    );
    expect(data.ingredients.map(({ whoInn }) => whoInn)).toEqual([
      "oxycodone",
      "",
    ]);
  });

  test("이어지지 않은 성분은 영문 기본명을 그대로 쓴다", () => {
    const data = toAssessmentData(medication(), "JP", linked, classifications);
    expect(data.ingredients[0]!.whoInn).toBe("plainium");
  });
});

describe("판정", () => {
  const policyId = "11111111-1111-4111-8111-111111111111";
  const ids = {
    engine: "22222222-2222-4222-8222-222222222222",
    narcotic: "33333333-3333-4333-8333-333333333333",
    clear: "44444444-4444-4444-8444-444444444444",
    mismatch: "55555555-5555-4555-8555-555555555555",
  };
  const evidence = [{ url: "https://example.test/jp", locator: "§1" }];
  const rule: AssessmentRule = {
    id: "jp-narcotics",
    type: "approval_required",
    parameters: {},
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetIngredientIds: ["oxycodone"],
    evidence,
  };
  const fixture: PolicyFixture = {
    medications: [
      {
        medicationId: policyId,
        data: {
          productName: "정책 약",
          imageUrl: null,
          medicationClass: "OTC",
          destinationClasses: null,
          maxDaily: null,
          ingredients: [],
        },
      },
    ],
    regulations: [{ countryCode: "JP", rule }],
  };
  const items = [
    medication({
      medicationId: ids.engine,
      entryId: "entry-engine",
      productName: "옥시 20",
      narcoticKind: "마약",
      medicationClass: "PRESCRIPTION",
      ingredients: [listed],
    }),
    medication({
      medicationId: ids.narcotic,
      entryId: "entry-narcotic",
      productName: "목록 밖 향정",
      narcoticKind: "향정",
    }),
    medication({
      medicationId: ids.clear,
      entryId: "entry-clear",
      productName: "일반 약",
    }),
    medication({
      medicationId: ids.mismatch,
      entryId: "entry-mismatch",
      productName: "이름 어긋남",
      ingredients: [{ ...listed, nameEn: "oxy-x", baseNameEn: "oxy-x" }],
    }),
  ];
  const base = inMemoryPolicyRepository(fixture);
  const app = createTestApp({
    catalog: inMemoryPolicyCatalog(fixture, {
      repository: {
        async loadAssessments(destination) {
          const loaded = await base.loadAssessments(destination);
          return (
            loaded && {
              ...loaded,
              policy: {
                ...loaded.policy,
                ingredientClassificationList: { ...classifications },
              },
            }
          );
        },
        async loadCatalogMedications(_destination, requested) {
          return {
            medications: items.filter((item) =>
              requested.includes(item.medicationId)
            ),
            linkedMaterialCodes: linked,
          };
        },
      },
    }),
  });
  const assess = (...medicationIds: string[]) =>
    request(app)
      .post("/api/assessments")
      .send({
        destination: "JP",
        medications: medicationIds.map((medicationId) => ({ medicationId })),
      });

  test("일본 목록 성분은 규정 엔진이 판정하고 근거 링크가 붙는다", async () => {
    const { body } = await assess(ids.engine).expect(200);
    expect(body.medications[0]).toMatchObject({
      productName: "옥시 20",
      status: "APPROVAL_REQUIRED",
      rules: [{ id: "jp-narcotics", status: "APPROVAL_REQUIRED" }],
    });
    expect(body.referenceSources).toEqual(evidence);
  });

  test("목록 밖 마약류는 불가이고 근거 링크가 없다", async () => {
    const { body } = await assess(ids.narcotic).expect(200);
    expect(body.medications[0]).toMatchObject({
      status: "PROHIBITED",
      displayLabel: "반입 금지",
      rules: [],
    });
    expect(body.referenceSources).toEqual([]);
  });

  test("성분을 모두 알고 걸리는 게 없으면 제한 미발견이다", async () => {
    const { body } = await assess(ids.clear).expect(200);
    expect(body.medications[0].status).toBe("NO_RESTRICTION_FOUND");
  });

  test("목록에 이어진 성분의 이름이 분류 목록과 다르면 보류다", async () => {
    const { body } = await assess(ids.mismatch).expect(200);
    expect(body.medications[0].status).toBe("UNKNOWN");
  });

  test("정책 품목과 카탈로그 품목이 요청 순서대로 섞여 나오고 개수가 맞다", async () => {
    const { body } = await assess(
      ids.clear,
      policyId,
      ids.engine,
      ids.narcotic
    ).expect(200);
    expect(
      body.medications.map((item: { productName: string }) => item.productName)
    ).toEqual(["일반 약", "정책 약", "옥시 20", "목록 밖 향정"]);
    expect(body.counts).toMatchObject({
      NO_RESTRICTION_FOUND: 1,
      APPROVAL_REQUIRED: 1,
      PROHIBITED: 1,
    });
    expect(
      Object.values(body.counts as Record<string, number>).reduce(
        (sum, count) => sum + count,
        0
      )
    ).toBe(4);
  });

  test("카탈로그에도 없는 품목은 거절한다", async () => {
    await assess("66666666-6666-4666-8666-666666666666").expect(400, {
      code: "UNSUPPORTED_MEDICATION",
    });
  });
});
