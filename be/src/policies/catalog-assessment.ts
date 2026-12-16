import type {
  AssessmentMedicationData,
  MedicationIngredient,
} from "../entity/assessment.js";
import type { AssessedMedication } from "../entity/assessment-result.js";
import {
  decisionLabels,
  type DecisionStatus,
} from "../entity/decision-status.js";
import { destinationClassFor } from "../entity/destination-class.js";
import type { IngredientClassificationList } from "../entity/ingredient-classification.js";

/**
 * 현재 정책에 검토한 품목 데이터가 없는 약(식약처 카탈로그 품목)의 판정.
 * 일본 규제 목록에 이어지는 성분이 있으면 카탈로그의 성분·함량으로 판정 입력을 만들어 규정 엔진에 태우고,
 * 그 밖의 약은 마약류 구분과 성분 확인 여부만으로 보수적으로 가른다.
 */

/** 카탈로그 품목의 성분 한 줄. 수치는 문자열이다. */
export interface CatalogIngredient {
  materialCode: string;
  nameEnMethod: string;
  nameEn: string | null;
  baseNameEn: string | null;
  saltSuffixEn: string | null;
  amount: string | null;
  unit: string | null;
}

/** 식약처 카탈로그의 정책 밖 품목 한 건 */
export interface CatalogMedication {
  medicationId: string;
  /** 카탈로그 행 ID. 판정 결과의 품목 데이터 버전 자리에 쓴다. */
  entryId: string;
  productName: string;
  narcoticKind: string | null;
  medicationClass: "OTC" | "PRESCRIPTION";
  dosageForm: string | null;
  /** 제형 분류(tablet, capsule, oral_liquid 등) */
  dosageFormClass: string | null;
  /** 제제 1단위의 총량. 방법이 per_quantity면 성분 함량의 분모 기준(예: 100 mL)이다. */
  unitTotal: { amount: string; unit: string; method: string | null } | null;
  /** 허가 용법·용량의 1일 최대 복용 단위 수(정·캡슐) */
  maxDailyUnits: string | null;
  ingredients: CatalogIngredient[];
}

/** 한국에서 마약류로 지정된 구분 */
const koreanNarcoticKinds = new Set(["마약", "향정", "한외마약"]);

/** 1정·1캡슐처럼 세어서 먹는 제형 분류. 엔진의 수량 단위로 그대로 쓴다. */
const countableClasses = new Set(["tablet", "capsule", "pill"]);

export type CatalogVerdict =
  "ENGINE" | "KOREAN_NARCOTIC" | "UNKNOWN_INGREDIENT" | "CLEAR";

/**
 * linkedMaterialCodes는 일본 규제 목록 물질에 연결된 식약처 성분(원료코드) 집합이다.
 * 목록에 이어지는 성분이 있으면 ENGINE(규정 엔진으로 판정)이다. 아니면 마약류는 불가,
 * 성분을 다 모르면 보류이고, 성분을 모두 알 때만 CLEAR다.
 */
export function screenCatalogMedication(
  {
    narcoticKind,
    ingredients,
  }: Pick<CatalogMedication, "narcoticKind"> & {
    ingredients: Pick<CatalogIngredient, "materialCode" | "nameEnMethod">[];
  },
  linkedMaterialCodes: ReadonlySet<string>
): CatalogVerdict {
  if (
    ingredients.some(({ materialCode }) =>
      linkedMaterialCodes.has(materialCode)
    )
  )
    return "ENGINE";
  if (narcoticKind !== null && koreanNarcoticKinds.has(narcoticKind))
    return "KOREAN_NARCOTIC";
  if (
    ingredients.length === 0 ||
    ingredients.some(({ nameEnMethod }) => nameEnMethod === "unresolved")
  )
    return "UNKNOWN_INGREDIENT";
  return "CLEAR";
}

/**
 * 성분의 INN(분류 목록 키). 일본 목록에 이어진 성분인데 이름이 목록 키와 다르면 빈 값을 돌려
 * 분류 불가(판단 보류)로 만든다. 이름이 어긋난 채 "목록에 없음"으로 통과하는 것을 막는다.
 */
function ingredientInn(
  { materialCode, baseNameEn, nameEn }: CatalogIngredient,
  linkedMaterialCodes: ReadonlySet<string>,
  classifications: IngredientClassificationList | null | undefined
) {
  const candidates = [baseNameEn, nameEn]
    .map((name) => name?.trim().toLowerCase() ?? "")
    .filter(Boolean);
  if (!linkedMaterialCodes.has(materialCode)) return candidates[0] ?? "";
  return (
    candidates.find(
      (name) => classifications && Object.hasOwn(classifications, name)
    ) ?? ""
  );
}

/** 규정 엔진에 넣을 판정 입력. 모르는 값은 비워 두어 엔진이 판단 보류로 처리하게 한다. */
export function toAssessmentData(
  medication: CatalogMedication,
  destination: string,
  linkedMaterialCodes: ReadonlySet<string>,
  classifications: IngredientClassificationList | null | undefined
): AssessmentMedicationData {
  const { dosageFormClass, unitTotal } = medication;
  const perQuantity = unitTotal?.method === "per_quantity";
  const countable =
    dosageFormClass !== null && countableClasses.has(dosageFormClass);
  const ingredients: MedicationIngredient[] = medication.ingredients.map(
    (ingredient) => {
      const whoInn = ingredientInn(
        ingredient,
        linkedMaterialCodes,
        classifications
      );
      return {
        ingredientId: whoInn || ingredient.materialCode,
        whoInn,
        amount: ingredient.amount,
        amountUnit: ingredient.unit,
        // 액제는 단위 총량(예: 100 mL)당 함량이고, 정제·캡슐은 1단위당 함량이다.
        basisQuantity: perQuantity ? unitTotal!.amount : "1",
        basisUnit: perQuantity ? unitTotal!.unit : (dosageFormClass ?? "unit"),
        saltForm: ingredient.saltSuffixEn,
      };
    }
  );
  // 일본의 독약·극약·처방전의약품 지정 목록이 없어 한국 전문의약품과 마약류를 처방약 범주로 추정한다.
  // 한국 일반의약품은 일본 지정 여부를 알 수 없으므로 미검토(UNREVIEWED)로 둔다.
  const destinationClasses: AssessmentMedicationData["destinationClasses"] =
    destination === "JP" &&
    (medication.medicationClass === "PRESCRIPTION" ||
      (medication.narcoticKind !== null &&
        koreanNarcoticKinds.has(medication.narcoticKind)))
      ? { JP: "PRESCRIPTION_CATEGORY" }
      : null;
  return {
    medicationDataVersion: medication.entryId,
    productName: medication.productName,
    imageUrl: null,
    medicationClass: medication.medicationClass,
    // 엔진의 제형 입력은 제형 분류(tablet, topical 등)다(ADR-0014). 분류를 모르면 비워 개수 상한 등을 판단 보류로 둔다.
    dosageForm:
      dosageFormClass && dosageFormClass !== "unknown" ? dosageFormClass : null,
    maxDaily:
      medication.maxDailyUnits && countable
        ? { quantity: medication.maxDailyUnits, unit: dosageFormClass! }
        : null,
    unitTotal:
      unitTotal && !perQuantity
        ? { amount: unitTotal.amount, unit: unitTotal.unit }
        : null,
    destinationClasses,
    destinationClass: destinationClassFor(destinationClasses, destination),
    ingredients,
  };
}

const verdictStatus: Record<
  Exclude<CatalogVerdict, "ENGINE">,
  DecisionStatus
> = {
  KOREAN_NARCOTIC: "PROHIBITED",
  UNKNOWN_INGREDIENT: "UNKNOWN",
  CLEAR: "NO_RESTRICTION_FOUND",
};

const verdictReason: Record<Exclude<CatalogVerdict, "ENGINE">, string> = {
  KOREAN_NARCOTIC:
    "한국에서 마약류로 지정된 의약품입니다. 일본 규제 목록에서 이 성분을 찾지 못했고 반입 기준을 검토하지 않아 반입 불가로 안내합니다.",
  UNKNOWN_INGREDIENT:
    "성분을 모두 확인하지 못해 일본 규제 목록과 대조하지 못했습니다.",
  CLEAR:
    "성분을 모두 확인했고 일본 규제 목록에 이어지는 성분이 없습니다. 이 품목의 기준은 따로 검토하지 않았습니다.",
};

const verdictAction: Record<Exclude<CatalogVerdict, "ENGINE">, string> = {
  KOREAN_NARCOTIC: "해당 의약품의 반입을 피하고 공식 안내를 확인하세요.",
  UNKNOWN_INGREDIENT: "출국 전에 관할 기관의 공식 안내를 확인하세요.",
  CLEAR: "출국 전에 최신 공식 안내를 확인하세요.",
};

/** 규정 엔진을 거치지 않는 정책 밖 품목의 판정 결과. 규정과 근거 링크는 없다. */
export function assessCatalogMedication(
  medication: CatalogMedication,
  verdict: Exclude<CatalogVerdict, "ENGINE">
): AssessedMedication {
  const status = verdictStatus[verdict];
  return {
    medicationId: medication.medicationId,
    medicationDataVersion: medication.entryId,
    productName: medication.productName,
    imageUrl: null,
    status,
    displayLabel: decisionLabels[status],
    reason: verdictReason[verdict],
    rules: [],
    nextAction: verdictAction[verdict],
    requiredProcedures: [],
  };
}
