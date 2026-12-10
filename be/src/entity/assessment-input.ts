import { Decimal } from "decimal.js";
import type { AssessmentMedicationData, AssessmentRule } from "./assessment.js";
import type {
  EvidenceGrade,
  QuoteLocation,
  QuoteVerification,
} from "./evidence-quote.js";
import {
  destinationClassFor,
  type DestinationClassesByCountry,
} from "./destination-class.js";
import {
  inEvidenceOrder,
  inIngredientOrder,
  type NextActions,
} from "./regulation.js";

/**
 * 판정 입력 매핑(#342). 판정 엔진이 읽는 기준(`AssessmentRule`)과 품목 데이터(`AssessmentMedicationData`)를
 * 여기서 한 번만 만든다. 적재본 조회(`repositories/mysql.ts`, DB 행)와 격리 판정 실행
 * (`loaders/policy-release/policy-simulation.ts`, 정책 원본 파일)은 각자 아래 view만 만들고 이 함수에 넘긴다.
 * 그래서 십진수 문자열화, 근거 투영, 순서가 두 경로에서 어긋나지 않는다.
 */

/** 십진수 값. 정책 원본의 문자열이나 DB의 `Decimal`(`toString`이 있는 값)을 받는다. */
export type DecimalValue = string | { toString(): string };

/** DB에 저장한 정밀도와 같은 문자열로 맞춘다(`Decimal.toString`). */
function decimalText(value: DecimalValue) {
  return new Decimal(value.toString()).toString();
}

function nullableDecimalText(value: DecimalValue | null | undefined) {
  return value == null ? null : decimalText(value);
}

/** 기준 하나를 판정 입력으로 바꾸는 데 필요한 값 */
export interface RuleView {
  /** 적재본은 규정 버전 ID, 격리 판정 실행은 규정 ID */
  id: string;
  ruleType: string;
  parameters: unknown;
  /** UTC 날짜 문자열(`YYYY-MM-DD`) */
  /** 현재 정책(ADR-0018)의 기준에는 시행일·종료일이 없다. */
  effectiveFrom?: string;
  effectiveTo?: string | null;
  targetType: AssessmentRule["targetType"];
  targetMedicationClass: AssessmentRule["targetMedicationClass"];
  targetDestinationClass: AssessmentRule["targetDestinationClass"];
  /** 대상 성분 ID. 순서는 이 함수가 정한다. */
  targetIngredientIds: readonly string[];
  /** 공식 근거와 그 출처 문서. 순서는 이 함수가 정한다. */
  evidence: readonly {
    sourceId: string;
    locator: string;
    url: string;
    authority: string;
    quote?: string;
    quoteLocation?: QuoteLocation;
    grade?: EvidenceGrade;
    translation?: string;
    quoteVerification?: QuoteVerification;
  }[];
  nextActions: NextActions;
}

/** 근거의 원문 인용 필드 중 값이 있는 것만 고른다. */
function quoteFieldsOf(item: RuleView["evidence"][number]) {
  const { quote, quoteLocation, grade, translation, quoteVerification } = item;
  return Object.fromEntries(
    Object.entries({
      quote,
      quoteLocation,
      grade,
      translation,
      quoteVerification,
    }).filter(([, value]) => value !== undefined)
  );
}

/** 기준 view를 판정 엔진이 읽는 기준으로 바꾼다. 근거의 확인일은 정책 버전의 검토일이다. */
export function toAssessmentRule(
  rule: RuleView,
  reviewedOn: string
): AssessmentRule {
  return {
    id: rule.id,
    type: rule.ruleType,
    parameters: rule.parameters,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
    targetType: rule.targetType,
    targetMedicationClass: rule.targetMedicationClass,
    targetDestinationClass: rule.targetDestinationClass,
    targetIngredientIds: inIngredientOrder(rule.targetIngredientIds),
    evidence: inEvidenceOrder(rule.evidence, (item) => item).map((item) => ({
      locator: item.locator,
      url: item.url,
      authority: item.authority,
      checkedOn: reviewedOn,
      // 인용이 없는 근거는 필드를 만들지 않아 기존 응답과 같다
      ...quoteFieldsOf(item),
    })),
    nextActions: rule.nextActions,
  };
}

/** 품목 하나를 판정 입력으로 바꾸는 데 필요한 값 */
export interface MedicationView {
  /** 적재본은 품목 버전 ID, 격리 판정 실행은 품목기준코드 */
  medicationDataVersion: string;
  productName: string;
  imageUrl: string | null;
  medicationClass: AssessmentMedicationData["medicationClass"];
  /** 제형. 확인하지 못했으면 null이다. */
  dosageForm?: string | null;
  /** 허가 1일 최대 복용량. 수량이나 단위를 확인하지 못했으면 null이다. */
  maxDaily: { quantity: DecimalValue; unit: string } | null;
  /** 제제 1단위의 총중량(식약처 단위 총량). 확인하지 못했으면 null이다. */
  unitTotal?: { amount: DecimalValue; unit: string } | null;
  destinationClasses: DestinationClassesByCountry | null;
  ingredients: readonly {
    ingredientId: string;
    whoInn: string;
    /** 함량을 확인하지 못했으면 null이다. */
    amount: DecimalValue | null;
    amountUnit: string | null;
    basisQuantity: DecimalValue;
    basisUnit: string;
    percentage: DecimalValue | null;
    /** 표시된 염 형태. 염이 없거나 확인하지 못했으면 null이다. */
    saltForm?: string | null;
  }[];
}

/** 품목 view를 판정 엔진이 읽는 품목 데이터로 바꾼다. 판정 목적지가 없으면 목적지 분류는 UNREVIEWED다. */
export function toAssessmentMedication(
  medication: MedicationView,
  destination?: string
): AssessmentMedicationData {
  return {
    medicationDataVersion: medication.medicationDataVersion,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    dosageForm: medication.dosageForm ?? null,
    maxDaily: medication.maxDaily
      ? {
          quantity: decimalText(medication.maxDaily.quantity),
          unit: medication.maxDaily.unit,
        }
      : null,
    unitTotal: medication.unitTotal
      ? {
          amount: decimalText(medication.unitTotal.amount),
          unit: medication.unitTotal.unit,
        }
      : null,
    destinationClasses: medication.destinationClasses,
    destinationClass: destinationClassFor(
      medication.destinationClasses,
      destination
    ),
    ingredients: medication.ingredients.map((ingredient) => ({
      ingredientId: ingredient.ingredientId,
      whoInn: ingredient.whoInn,
      amount: nullableDecimalText(ingredient.amount),
      amountUnit: ingredient.amountUnit,
      basisQuantity: decimalText(ingredient.basisQuantity),
      basisUnit: ingredient.basisUnit,
      percentage: nullableDecimalText(ingredient.percentage),
      saltForm: ingredient.saltForm ?? null,
    })),
  };
}
