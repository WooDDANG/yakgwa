import request from "supertest";
import { describe, expect, test } from "vitest";
import type { AssessmentRule } from "../src/entity/assessment.js";
import {
  catalogCountUnit,
  catalogQuantityUnit,
  catalogStrengths,
  whoInnByCatalogName,
} from "../src/entity/catalog-ingredient.js";
import { approvalPendingLabel } from "../src/entity/decision-status.js";
import type { IngredientClassificationList } from "../src/entity/ingredient-classification.js";
import {
  screenCatalogMedication,
  toAssessmentData,
  type CatalogIngredient,
  type CatalogMedication,
} from "../src/policies/catalog-assessment.js";
import { defaultCountUnit } from "../src/policies/count-limit.js";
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

  test("성분을 모두 알면 목록에 걸리는 게 없어도 규정 엔진이 판정한다", () => {
    expect(screenCatalogMedication(medication(), linked)).toBe("ENGINE");
    expect(
      screenCatalogMedication(medication({ narcoticKind: "의약품" }), linked)
    ).toBe("ENGINE");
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

  test("식약처 영문 이름이 WHO INN과 다르면 INN으로 바꾼다", () => {
    const named = (baseNameEn: string, materialCode = "M-PLAIN") =>
      ingredient({ materialCode, nameEn: baseNameEn, baseNameEn });
    const innOf = (
      item: CatalogIngredient,
      list: IngredientClassificationList = classifications
    ) =>
      toAssessmentData(medication({ ingredients: [item] }), "JP", linked, list)
        .ingredients[0]!.whoInn;
    expect(innOf(named("acetaminophen"))).toBe("paracetamol");
    expect(innOf(named("chlorpheniramine"))).toBe("chlorphenamine");
    // 목록에 이어진 성분도 INN으로 바꾼 이름으로 분류 목록 키를 찾는다.
    expect(
      innOf(named("acetaminophen", "M-LISTED"), {
        paracetamol: { code: "NOT_LISTED", schedule: null, basis: [] },
      })
    ).toBe("paracetamol");
  });
});

describe("검색 결과의 성분 함량과 수량 단위", () => {
  const source = (overrides: Partial<CatalogIngredient> = {}) => ({
    ...ingredient(overrides),
    nameKr: "가상성분",
  });
  const strengthsOf = (
    overrides: Partial<CatalogMedication> = {},
    ingredients = [source()]
  ) => catalogStrengths(medication(overrides), ingredients);

  test("정제는 1정당 함량을 싣고, 수량 단위가 판정 입력의 함량 기준 단위와 같다", () => {
    expect(strengthsOf()).toEqual([
      {
        whoInn: "plainium",
        amount: "500",
        amountUnit: "mg",
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ]);
    const data = toAssessmentData(medication(), "JP", linked, classifications);
    expect(catalogQuantityUnit(medication())).toBe(
      data.ingredients[0]!.basisUnit
    );
    expect(data.maxDaily?.unit).toBe(catalogQuantityUnit(medication()));
  });

  test("부피당 함량인 액제·주사제는 단위 총량당 함량이고 수량 단위는 그 부피 단위다", () => {
    for (const dosageFormClass of ["oral_liquid", "injection"]) {
      expect(
        strengthsOf({
          dosageFormClass,
          unitTotal: { amount: "100", unit: "mL", method: "per_quantity" },
        })
      ).toEqual([
        {
          whoInn: "plainium",
          amount: "500",
          amountUnit: "mg",
          basisQuantity: "100",
          basisUnit: "mL",
        },
      ]);
    }
  });

  test("정·캡슐·환은 단위 총량이 질량당으로 적혀 있어도 제형 분류로 세고, 함량 기준이 달라 이름만 싣는다", () => {
    for (const dosageFormClass of ["tablet", "capsule", "pill"]) {
      const fields = {
        dosageFormClass,
        unitTotal: { amount: "800", unit: "mg", method: "per_quantity" },
      };
      expect(strengthsOf(fields)).toEqual([
        {
          whoInn: "plainium",
          amount: null,
          amountUnit: null,
          basisQuantity: "1",
          basisUnit: dosageFormClass,
        },
      ]);
      // 허가 1일 최대 복용량의 단위와 같아 며칠분은 계산되고, 성분 총량은 어림하지 않는다.
      const data = toAssessmentData(
        medication(fields),
        "JP",
        linked,
        classifications
      );
      expect(data.maxDaily?.unit).toBe(catalogQuantityUnit(fields));
      expect(data.ingredients[0]!.basisUnit).toBe("mg");
    }
  });

  test.each([
    ["injection", { amount: "5", unit: "mL", method: "unit_with_weight" }],
    ["powder_granule", { amount: "1", unit: "g", method: "per_quantity" }],
    ["oral_liquid", null],
    ["unknown", null],
    [null, null],
  ])(
    "세는 단위를 확인하지 못한 제형(%s)은 개수로 세고, 성분 총량을 어림하지 않게 함량 기준 단위와 다르게 둔다",
    (dosageFormClass, unitTotal) => {
      const fields = { dosageFormClass, unitTotal };
      expect(catalogQuantityUnit(fields)).toBe(catalogCountUnit);
      expect(strengthsOf(fields)).toEqual([
        {
          whoInn: "plainium",
          amount: null,
          amountUnit: null,
          basisQuantity: "1",
          basisUnit: catalogCountUnit,
        },
      ]);
      const data = toAssessmentData(
        medication(fields),
        "JP",
        linked,
        classifications
      );
      expect(data.ingredients[0]!.basisUnit).not.toBe(catalogCountUnit);
    }
  );

  test.each(["topical", "eye", "patch", "nasal", "ear"])(
    "외용제(%s)는 개수 상한 기준이 읽는 개수로 세고, 함량 기준이 달라 이름만 싣는다",
    (dosageFormClass) => {
      expect(catalogCountUnit).toBe(defaultCountUnit);
      for (const unitTotal of [
        { amount: "1", unit: "g", method: "per_quantity" },
        { amount: "11.25", unit: "mg", method: "unit_with_weight" },
        null,
      ]) {
        expect(strengthsOf({ dosageFormClass, unitTotal })).toEqual([
          {
            whoInn: "plainium",
            amount: null,
            amountUnit: null,
            basisQuantity: "1",
            basisUnit: defaultCountUnit,
          },
        ]);
      }
    }
  );

  test("함량을 모르는 성분은 이름과 단위만 싣는다", () => {
    expect(strengthsOf({}, [source({ amount: null })])).toEqual([
      {
        whoInn: "plainium",
        amount: null,
        amountUnit: null,
        basisQuantity: "1",
        basisUnit: "tablet",
      },
    ]);
  });

  test("이름은 판정과 같은 영문 이름이고, 영문명이 없으면 한글 원료명이며, 이름 순으로 정렬한다", () => {
    expect(
      strengthsOf({}, [
        source({ nameEn: "Zeta Hydrochloride", baseNameEn: "zeta" }),
        source({ nameEn: "Acetaminophen", baseNameEn: "acetaminophen" }),
        source({ nameEn: null, baseNameEn: null, nameEnMethod: "unresolved" }),
      ]).map(({ whoInn }) => whoInn)
    ).toEqual(["paracetamol", "zeta", "가상성분"]);
  });

  test("식약처 이름 표는 소문자 이름만 담고, 바꿀 이름이 다시 바뀌지 않는다", () => {
    for (const [catalogName, whoInn] of whoInnByCatalogName) {
      expect(catalogName).toBe(catalogName.trim().toLowerCase());
      expect(whoInnByCatalogName.has(whoInn)).toBe(false);
    }
  });
});

describe("판정", () => {
  const policyId = "11111111-1111-4111-8111-111111111111";
  const ids = {
    engine: "22222222-2222-4222-8222-222222222222",
    narcotic: "33333333-3333-4333-8333-333333333333",
    plain: "44444444-4444-4444-8444-444444444444",
    mismatch: "55555555-5555-4555-8555-555555555555",
    prescription: "77777777-7777-4777-8777-777777777777",
    unapproved: "88888888-8888-4888-8888-888888888888",
    liquid: "99999999-9999-4999-8999-999999999999",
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
  // 일본 정책처럼 목적지 분류마다 며칠분 기준이 있고, 허가 대상 마약 성분은 며칠분 기준에서 뺀다.
  const daysSupply = (
    id: string,
    targetDestinationClass: "PRESCRIPTION_CATEGORY" | "UNREVIEWED",
    doseSource: "APPROVED_MAX" | "TRAVELER"
  ): AssessmentRule => ({
    id,
    type: "days_supply_limit",
    parameters: {
      maxDays: 30,
      doseSource,
      onExceed: "APPROVAL_REQUIRED",
      requiredProcedure: "IMPORT_CONFIRMATION",
      excludedIngredients: ["oxycodone"],
    },
    targetType: "DESTINATION_CLASS",
    targetMedicationClass: null,
    targetDestinationClass,
    targetIngredientIds: [],
    evidence,
  });
  const unapproved: AssessmentRule = {
    id: "jp-unapproved-ingredients",
    type: "approval_required",
    parameters: { requiredProcedure: "IMPORT_CONFIRMATION" },
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetIngredientIds: ["isotretinoin"],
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
    regulations: [
      rule,
      daysSupply("jp-days-supply-unreviewed", "UNREVIEWED", "APPROVED_MAX"),
      daysSupply(
        "jp-days-supply-prescription",
        "PRESCRIPTION_CATEGORY",
        "TRAVELER"
      ),
      unapproved,
    ].map((rule) => ({ countryCode: "JP", rule })),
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
      medicationId: ids.plain,
      entryId: "entry-plain",
      productName: "일반 약",
    }),
    medication({
      medicationId: ids.prescription,
      entryId: "entry-prescription",
      productName: "전문 약",
      medicationClass: "PRESCRIPTION",
    }),
    medication({
      medicationId: ids.unapproved,
      entryId: "entry-unapproved",
      productName: "미승인 성분 약",
      medicationClass: "PRESCRIPTION",
      dosageFormClass: "capsule",
      ingredients: [
        ingredient({
          materialCode: "M-ISO",
          nameEn: "Isotretinoin",
          baseNameEn: "isotretinoin",
          amount: "10",
        }),
      ],
    }),
    medication({
      medicationId: ids.liquid,
      entryId: "entry-liquid",
      productName: "일반 시럽",
      dosageFormClass: "oral_liquid",
      unitTotal: { amount: "100", unit: "mL", method: "per_quantity" },
      maxDailyUnits: null,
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
  type Line = { medicationId: string; quantity?: number; unit?: string };
  const assess = (...lines: (string | Line)[]) =>
    request(app)
      .post("/api/assessments")
      .send({
        destination: "JP",
        medications: lines.map((line) =>
          typeof line === "string" ? { medicationId: line } : line
        ),
      });
  const tablets = (medicationId: string, quantity: number): Line => ({
    medicationId,
    quantity,
    unit: "tablet",
  });
  const importConfirmation = [{ type: "IMPORT_CONFIRMATION" }];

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

  test("목록에 걸리는 성분이 없어도 며칠분 기준으로 판정하고 근거 링크가 붙는다", async () => {
    // 허가 1일 최대 8정: 16정은 2일분, 400정은 50일분이다.
    const within = await assess(tablets(ids.plain, 16)).expect(200);
    expect(within.body.medications[0]).toMatchObject({
      productName: "일반 약",
      status: "NO_RESTRICTION_FOUND",
      rules: [
        { id: "jp-days-supply-unreviewed", status: "NO_RESTRICTION_FOUND" },
      ],
      requiredProcedures: [],
    });
    expect(within.body.referenceSources).toEqual(evidence);

    const over = await assess(tablets(ids.plain, 400)).expect(200);
    expect(over.body.medications[0]).toMatchObject({
      status: "APPROVAL_REQUIRED",
      rules: [{ id: "jp-days-supply-unreviewed", status: "APPROVAL_REQUIRED" }],
      requiredProcedures: importConfirmation,
    });
  });

  test("반입 수량이 없으면 며칠분 기준을 넘는 것으로 보고 승인 필요로 안내한다", async () => {
    const { body } = await assess(ids.plain).expect(200);
    expect(body.medications[0]).toMatchObject({
      status: "APPROVAL_REQUIRED",
      rules: [{ id: "jp-days-supply-unreviewed", status: "APPROVAL_REQUIRED" }],
      requiredProcedures: importConfirmation,
    });
  });

  test("한국 전문의약품은 본인 1일 복용량을 묻고 며칠분을 계산한다", async () => {
    const line = tablets(ids.prescription, 60);
    const asked = await assess(line).expect(200);
    expect(asked.body.medications[0]).toMatchObject({
      status: "UNKNOWN",
      rules: [{ id: "jp-days-supply-prescription", status: "UNKNOWN" }],
    });
    expect(asked.body.questions).toMatchObject([
      {
        ruleIds: ["jp-days-supply-prescription"],
        state: "AWAITING_ANSWER",
        constraints: { unit: "tablet" },
      },
    ]);
    const { questionId } = asked.body.questions[0];
    const answered = (amount: number) =>
      request(app)
        .post("/api/assessments")
        .send({
          destination: "JP",
          medications: [line],
          answers: [{ questionId, value: { amount } }],
        })
        .expect(200);
    // 60정을 하루 3정씩 먹으면 20일분, 하루 1정씩 먹으면 60일분이다.
    expect((await answered(3)).body.medications[0]).toMatchObject({
      status: "NO_RESTRICTION_FOUND",
      requiredProcedures: [],
    });
    expect((await answered(1)).body.medications[0]).toMatchObject({
      status: "APPROVAL_REQUIRED",
      requiredProcedures: importConfirmation,
    });
  });

  test("성분 이름으로 거는 규정은 목록에 이어지지 않은 성분에도 적용된다", async () => {
    const { body } = await assess({
      medicationId: ids.unapproved,
      quantity: 10,
      unit: "capsule",
    }).expect(200);
    const [item] = body.medications;
    expect(item).toMatchObject({
      status: "UNKNOWN",
      displayLabel: approvalPendingLabel,
      requiredProcedures: importConfirmation,
    });
    expect(
      item.rules.map((rule: { id: string; status: string }) => [
        rule.id,
        rule.status,
      ])
    ).toEqual([
      ["jp-days-supply-prescription", "UNKNOWN"],
      ["jp-unapproved-ingredients", "APPROVAL_REQUIRED"],
    ]);
  });

  test("허가 1일 최대 복용량을 모르는 일반의약품은 판단 보류다", async () => {
    const { body } = await assess({
      medicationId: ids.liquid,
      quantity: 200,
      unit: "mL",
    }).expect(200);
    expect(body.medications[0]).toMatchObject({
      status: "UNKNOWN",
      rules: [{ id: "jp-days-supply-unreviewed", status: "UNKNOWN" }],
    });
  });

  test("목록에 이어진 성분의 이름이 분류 목록과 다르면 보류다", async () => {
    const { body } = await assess(ids.mismatch).expect(200);
    expect(body.medications[0].status).toBe("UNKNOWN");
  });

  test("정책 품목과 카탈로그 품목이 요청 순서대로 섞여 나오고 개수가 맞다", async () => {
    const { body } = await assess(
      tablets(ids.plain, 16),
      policyId,
      ids.engine,
      ids.narcotic
    ).expect(200);
    expect(
      body.medications.map((item: { productName: string }) => item.productName)
    ).toEqual(["일반 약", "정책 약", "옥시 20", "목록 밖 향정"]);
    // 수량이 없는 정책 약과 옥시 20은 승인 필요다.
    expect(body.counts).toMatchObject({
      NO_RESTRICTION_FOUND: 1,
      APPROVAL_REQUIRED: 2,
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
