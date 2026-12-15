import { z } from "zod";
import { evidenceQuoteFields } from "../entity/evidence-quote.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { MedicationView } from "../entity/assessment-input.js";
import { coverageStatuses, regulatoryAreas } from "../entity/coverage.js";
import type { NextActions } from "../entity/regulation.js";
import {
  classificationCodes,
  psychotropicSchedules,
  type IngredientClassificationList,
} from "../entity/ingredient-classification.js";
import { decisionStatuses } from "../entity/decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  type DestinationClassesByCountry,
} from "../entity/destination-class.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";

// regulation_version.next_actions JSON. 적재기가 검증해 넣지만, 읽을 때도 형식을 확인한 뒤 좁힌다.
export const storedNextActions = z
  .partialRecord(z.enum(decisionStatuses), z.string())
  .nullable() satisfies z.ZodType<NextActions>;

// policy_release.classification_json. 나라 코드 → (WHO INN → 분류). 적재기가 검증해 넣지만 읽을 때도 확인한다.
export const storedClassifications = z
  .record(
    z.string(),
    z.record(
      z.string(),
      z.strictObject({
        code: z.enum(classificationCodes),
        schedule: z.enum(psychotropicSchedules).nullable(),
        basis: z.array(
          z.strictObject({ sourceId: z.string(), locator: z.string() })
        ),
      })
    )
  )
  .nullable() satisfies z.ZodType<Record<
  string,
  IngredientClassificationList
> | null>;

// medication_version.destination_classes JSON. 나라 코드 → 목적지 분류.
export const storedDestinationClasses = z
  .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
  .nullable() satisfies z.ZodType<DestinationClassesByCountry | null>;

const storedIngredient = z.object({
  whoInn: z.string(),
  amount: z.string().nullable(),
  amountUnit: z.string().nullable(),
  basisQuantity: z.string(),
  basisUnit: z.string(),
  percentage: z.string().nullable().optional(),
  saltForm: z.string().nullable().optional(),
});
export const storedIngredients = z.array(storedIngredient);

export const storedTargetIngredients = z.array(z.string());

export const storedEvidence = z.array(
  z.object({
    sourceId: z.string(),
    sourceSnapshotId: z.string(),
    locator: z.string(),
    // 원문 인용(#450). 이 필드가 생기기 전에 적재한 규정 버전에는 없다.
    // 읽을 때는 인용 필드가 어긋나도 판정 전체를 막지 않고 그 필드만 뺀다(쓸 때 검사한다).
    quote: evidenceQuoteFields.quote.catch(undefined),
    quoteLocation: evidenceQuoteFields.quoteLocation.catch(undefined),
    grade: evidenceQuoteFields.grade.catch(undefined),
    translation: evidenceQuoteFields.translation.catch(undefined),
    quoteVerification: evidenceQuoteFields.quoteVerification.catch(undefined),
  })
);

export const storedCoverage = z.record(
  z.string(),
  z.partialRecord(z.enum(regulatoryAreas), z.enum(coverageStatuses))
);

/** DB의 날짜 값을 판정에 쓰는 UTC 날짜 문자열(`YYYY-MM-DD`)로 바꾼다. */
export function toUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function toIngredientStrengths(
  ingredientsJson: Prisma.JsonValue
): MedicationSearchResult["strengths"] {
  return storedIngredients
    .parse(ingredientsJson)
    .sort((a, b) => a.whoInn.localeCompare(b.whoInn))
    .map(({ whoInn, amount, amountUnit, basisQuantity, basisUnit }) => ({
      whoInn,
      amount,
      amountUnit,
      basisQuantity,
      basisUnit,
    }));
}

/** 품목 버전 행에서 판정 입력 매핑이 받는 품목 view를 만든다. */
export function toMedicationView(
  medication: Prisma.MedicationVersionGetPayload<Record<string, never>>
): MedicationView {
  return {
    medicationDataVersion: medication.id,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    dosageForm: medication.dosageForm,
    maxDaily:
      medication.maxDailyQuantity && medication.maxDailyUnit
        ? {
            quantity: medication.maxDailyQuantity,
            unit: medication.maxDailyUnit,
          }
        : null,
    unitTotal:
      medication.unitTotalAmount && medication.unitTotalUnit
        ? {
            amount: medication.unitTotalAmount,
            unit: medication.unitTotalUnit,
          }
        : null,
    destinationClasses: storedDestinationClasses.parse(
      medication.destinationClasses
    ),
    ingredients: storedIngredients
      .parse(medication.ingredientsJson)
      .map((item) => ({
        ingredientId: item.whoInn,
        whoInn: item.whoInn,
        amount: item.amount,
        amountUnit: item.amountUnit,
        basisQuantity: item.basisQuantity,
        basisUnit: item.basisUnit,
        percentage: item.percentage ?? null,
        saltForm: item.saltForm ?? null,
      })),
  };
}
