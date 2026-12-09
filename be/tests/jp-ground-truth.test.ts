import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Decimal } from "decimal.js";
import { beforeAll, describe, expect, test } from "vitest";
import type {
  AssessmentData,
  AssessmentPolicy,
  AssessmentSelection,
  FollowUpAnswer,
  MedicationIngredient,
} from "../src/entity/assessment.js";
import type { DecisionStatus } from "../src/entity/decision-status.js";
import {
  buildMfdsCatalog,
  mfdsCatalogFiles,
} from "../src/loaders/mfds-catalog.js";
import {
  catalogAssessmentData,
  itemUnit,
} from "../src/loaders/policy-release/policy-comparison.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";
import { assessSelection } from "../src/policies/assessment.js";
import { dailyDoseFieldId } from "../src/policies/days-supply.js";
import { questionIdFor } from "../src/policies/input-registry.js";

interface Amount {
  value: number;
  unit: string;
}

interface GoldenCase {
  id: string;
  label_ko: string;
  input: {
    country: "JP";
    direction: "IMPORT";
    travelDate: string;
    medicationId?: string;
    productName?: string;
    ingredientInn: string;
    quantity?: number;
    dailyDose?: number;
    dosageForm?: string;
    medicationClass?: AssessmentData["medicationClass"];
    standardPackage?: boolean;
    totalAmount?: Amount;
    unitTotal?: Amount;
    concentrationPercent?: number;
    concentrationBasis?: "FREE_BASE" | "LABELED_SALT";
    saltForm?: string;
  };
  expect: DecisionStatus;
  requiredProcedures: string[];
}

// AI 격리 검증 샌드박스(ADR-0007)의 저장소 사본에는 보호 경로인 be/tests/evaluation/이 들어가지 않는다.
// 정답 파일이 없으면 이 묶음을 건너뛴다.
const goldenFile = new URL(
  "./evaluation/ground_truth/JP-459.json",
  import.meta.url
);
const goldenAvailable = existsSync(goldenFile);
const { cases } = (
  goldenAvailable ? JSON.parse(readFileSync(goldenFile, "utf8")) : { cases: [] }
) as { cases: GoldenCase[] };

const docsDir = process.env.YAKGWA_SOURCE_DOCS_DIR;
const catalogPaths = docsDir
  ? mfdsCatalogFiles.map((name) => join(docsDir, "normalized", name))
  : null;
const catalogAvailable = catalogPaths?.every(existsSync) ?? false;

function readCatalog() {
  if (!catalogPaths || !catalogAvailable) return null;
  const [products, ingredients, productIngredients, dosage] = catalogPaths.map(
    (file) => readFileSync(file, "utf8")
  );
  return buildMfdsCatalog({
    products: products!,
    ingredients: ingredients!,
    productIngredients: productIngredients!,
    dosage: dosage!,
  });
}

function makeSelection(
  { id, label_ko, input }: GoldenCase,
  policy: AssessmentPolicy,
  catalog: ReturnType<typeof readCatalog>
): AssessmentSelection {
  const item = input.medicationId
    ? catalog?.get(input.medicationId)
    : undefined;
  if (input.medicationId && !item) {
    throw new Error(
      `${id} — MFDS 품목 ${input.medicationId}을 찾을 수 없습니다.`
    );
  }

  const unit = input.standardPackage ? "개" : item ? itemUnit(item) : "정";
  const catalogData = item ? catalogAssessmentData(item, policy) : undefined;
  const unitTotal = input.unitTotal
    ? { amount: String(input.unitTotal.value), unit: input.unitTotal.unit }
    : catalogData?.unitTotal;
  // 정답의 일반명 별칭을 WHO INN으로 옮긴다.
  const whoInn =
    input.ingredientInn === "amphetamine" ? "amfetamine" : input.ingredientInn;
  const ingredient: MedicationIngredient = {
    ingredientId: whoInn,
    whoInn,
    amount: null,
    amountUnit: null,
    basisQuantity: "1",
    basisUnit: unit,
    percentage: input.concentrationPercent?.toString(),
    saltForm: input.saltForm,
  };

  if (input.concentrationPercent !== undefined && unitTotal) {
    ingredient.amount = new Decimal(unitTotal.amount)
      .times(input.concentrationPercent)
      .div(100)
      .toString();
    ingredient.amountUnit = unitTotal.unit;
    // 골든의 FREE_BASE 비율은 이미 유리 염기로 환산된 값이므로 함량도 같은 기준으로 표현한다.
    if (input.concentrationBasis === "FREE_BASE") ingredient.saltForm = null;
  }
  if (input.totalAmount && input.quantity !== undefined) {
    ingredient.amount = String(input.totalAmount.value);
    ingredient.amountUnit = input.totalAmount.unit;
    ingredient.basisQuantity = String(input.quantity);
  }

  let ingredients = catalogData?.ingredients ?? [ingredient];
  if (input.totalAmount || input.concentrationPercent !== undefined) {
    ingredients = [
      ...ingredients.filter((entry) => entry.whoInn !== whoInn),
      ingredient,
    ];
  }

  const medicationClass =
    input.medicationClass ?? catalogData?.medicationClass ?? "PRESCRIPTION";
  const destinationClass = input.medicationClass
    ? input.medicationClass === "PRESCRIPTION"
      ? "PRESCRIPTION_CATEGORY"
      : "OTHER"
    : input.standardPackage
      ? "UNREVIEWED"
      : (catalogData?.destinationClass ?? "PRESCRIPTION_CATEGORY");

  // 정답의 반입일을 규칙 유효기간 비교에 사용한다. 엔진에 없는 처방 확인과 체류 목적은 아래 판정을 바꾸지 않는다.
  const data: AssessmentData = {
    ...policy,
    reviewedOn: input.travelDate,
    medicationDataVersion: item?.itemCode ?? id,
    productName: input.productName ?? item?.productName ?? label_ko,
    medicationClass,
    destinationClass,
    dosageForm:
      input.dosageForm === "ointment"
        ? "topical"
        : (input.dosageForm ?? catalogData?.dosageForm),
    maxDaily:
      catalogData?.maxDaily ??
      (!item && input.dailyDose !== undefined
        ? { quantity: String(input.dailyDose), unit }
        : null),
    unitTotal,
    ingredients,
  };
  return {
    input: {
      medicationId: input.medicationId ?? id,
      quantity: input.quantity,
      unit,
    },
    data,
  };
}

/** 알려진 불일치. 이유가 사라지면(구현이 정답에 맞으면) test.fails가 실패하므로 이 표에서 뺀다. */
const knownMismatches = new Map([
  [
    "midazolam-injection",
    "주사제 향정신약(휴대 시 의사 서류 필요)은 D21 이연 범위라 아직 판정하지 않는다.",
  ],
  [
    "mifeprex-prescribed",
    "처방 여부 입력이 엔진에 없어 미승인 성분을 처방 확인에 따라 나누지 못한다(후속 이슈).",
  ],
  [
    "mifeprex-without-prescription",
    "처방 여부 입력이 엔진에 없어 처방 없는 자기 판단 사용을 금지로 판정하지 못한다(후속 이슈).",
  ],
  [
    "tenormin-treatment-during-stay-unknown",
    "일본 체류 중 본인 치료 여부 입력이 엔진에 없어 미확인을 판단 보류로 판정하지 못한다(후속 이슈).",
  ],
]);

describe.skipIf(!goldenAvailable)("#459 일본 휴대 반입 독립 정답", () => {
  let policy: AssessmentPolicy;
  let catalog: ReturnType<typeof readCatalog>;
  beforeAll(async () => {
    const files = await readPolicyFilesFromDirectory(
      fileURLToPath(new URL("../../data/policies", import.meta.url))
    );
    policy = policyAssessmentBatch(
      parsePolicyFiles(files),
      "JP",
      "jp-ground-truth"
    ).policy;
    catalog = readCatalog();
  });

  for (const fixture of cases) {
    const { id, label_ko, input } = fixture;
    const skip = input.medicationId !== undefined && !catalogAvailable;
    const known = knownMismatches.get(id);
    const run = skip ? test.skip : known ? test.fails : test;
    run(
      `${id} — ${label_ko}${skip ? " (MFDS CSV 없음)" : ""}${known ? ` (알려진 불일치: ${known})` : ""}`,
      () => {
        const selection = makeSelection(fixture, policy, catalog);
        const answers: FollowUpAnswer[] =
          input.dailyDose === undefined
            ? []
            : [
                {
                  questionId: questionIdFor(
                    dailyDoseFieldId,
                    selection.input.medicationId
                  ),
                  value: {
                    amount: input.dailyDose,
                    unit: selection.input.unit,
                  },
                },
              ];
        const result = assessSelection([selection], answers);
        const [medication] = result.medications;
        const actual = {
          status: medication!.status,
          requiredProcedures: medication!.requiredProcedures
            .map(({ type }) => type)
            .sort(),
        };
        const expected = {
          status: fixture.expect,
          requiredProcedures: [...fixture.requiredProcedures].sort(),
        };
        const applied = medication!.rules
          .map(({ id, status, reason }) => `${id} → ${status} (${reason})`)
          .join("\n");
        expect(actual, `${id}\n적용 규정\n${applied || "없음"}`).toEqual(
          expected
        );
      }
    );
  }
});
