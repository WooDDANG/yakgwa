import type {
  AssessmentData,
  AssessmentMedication,
  AssessmentPolicy,
  AssessmentSelection,
  FollowUpAnswer,
} from "../../entity/assessment.js";
import type { CatalogItem } from "../../entity/catalog.js";
import type { DecisionStatus } from "../../entity/decision-status.js";
import { assessSelection } from "../../policies/assessment.js";
import { isMassUnit } from "../../policies/ingredient-totals.js";

/**
 * 카탈로그 품목을 일본 판정 입력으로 바꾸고 판정을 요약한다. 일본 골든·정답 시험이 쓴다.
 * 판정은 판정 API와 같은 `assessSelection`이라 DB 없이 돈다. 입력은 식약처 카탈로그에서 만든다
 * (`catalogAssessmentData`). 규칙이 읽는 값은 모두 카탈로그 파생값이다.
 * 일본 처방약 범주는 한국 전문의약품이 처방전의약품이라는 간주(D3)를 따른다.
 */

/** 카탈로그 품목이 쓰는 반입 수량 단위. 식약처 포장 단위(정·캡슐 등)이고 없으면 `단위`다. */
export function itemUnit(item: CatalogItem) {
  return item.mfds?.unitKind || "단위";
}

/** 카탈로그 품목에서 일본 판정 입력을 만든다. 정책 쪽 값(규칙·분류 목록)은 `policy`가 채운다. */
export function catalogAssessmentData(
  item: CatalogItem,
  policy: AssessmentPolicy
): AssessmentData {
  const mfds = item.mfds;
  const unit = itemUnit(item);
  const medicationClass = mfds?.medicationClass ?? "PRESCRIPTION";
  const maxDaily =
    mfds?.maxDailyUnits && Number(mfds.maxDailyUnits) > 0
      ? { quantity: mfds.maxDailyUnits, unit }
      : null;
  const unitTotal =
    mfds?.unitTotalAmount &&
    mfds.unitTotalUnit &&
    isMassUnit(mfds.unitTotalUnit)
      ? { amount: mfds.unitTotalAmount, unit: mfds.unitTotalUnit }
      : null;
  const ingredients = (item.mfdsIngredients ?? []).map((row) => {
    const whoInn = (row.baseNameEn ?? "").trim().toLowerCase();
    return {
      // 영문 기본명을 정하지 못한 성분은 INN이 없어 분류할 수 없다. 원료코드로 구분만 한다.
      ingredientId: whoInn || `unmapped:${row.materialCode}`,
      whoInn,
      amount: row.amountValue,
      amountUnit: row.amountValue ? row.unit : null,
      basisQuantity: "1",
      basisUnit: unit,
      percentage: null,
      saltForm: row.saltSuffixEn?.trim().toLowerCase() || null,
    };
  });
  return {
    ...policy,
    medicationDataVersion: item.itemCode,
    productName: item.productName,
    imageUrl: item.imageUrl ?? null,
    medicationClass,
    dosageForm:
      !mfds || mfds.dosageFormClass === "unknown" ? null : mfds.dosageFormClass,
    maxDaily,
    unitTotal,
    destinationClasses: {
      JP:
        medicationClass === "PRESCRIPTION" ? "PRESCRIPTION_CATEGORY" : "OTHER",
    },
    destinationClass:
      medicationClass === "PRESCRIPTION" ? "PRESCRIPTION_CATEGORY" : "OTHER",
    ingredients,
  };
}

/** 비교에 쓰는 판정 요약 */
export interface ComparedOutcome {
  status: DecisionStatus;
  procedures: string[];
  /** 규정 ID → 그 기준의 판정 상태(적용한 규정만) */
  rules: Record<string, DecisionStatus>;
  /** 판단 보류·승인 필요인 기준의 이유 */
  reasons: Record<string, string>;
}

/**
 * 한 품목을 판정한다. 교체 전 정책의 본인 1일 복용량 질문(`TRAVELER`)에는 허가 1일 최대 복용량으로
 * 답해, 질문 때문에 판단 보류가 되는 일 없이 같은 입력으로 비교한다.
 */
export function assessForComparison(
  input: AssessmentMedication,
  data: AssessmentData
): ComparedOutcome {
  const selection: [AssessmentSelection] = [{ input, data }];
  let result = assessSelection(selection);
  if (result.questions.length) {
    const answers: FollowUpAnswer[] = result.questions.map((question) => ({
      questionId: question.questionId,
      value: {
        amount: Number(data.maxDaily?.quantity ?? 1),
        unit: question.constraints.unit ?? input.unit,
      },
    }));
    result = assessSelection(selection, answers);
  }
  const [medication] = result.medications;
  const rules = Object.fromEntries(
    medication!.rules.map((rule) => [rule.id, rule.status])
  );
  const reasons = Object.fromEntries(
    medication!.rules
      .filter((rule) => rule.status !== "NO_RESTRICTION_FOUND")
      .map((rule) => [rule.id, rule.reason])
  );
  return {
    status: medication!.status,
    procedures: medication!.requiredProcedures.map(({ type }) => type).sort(),
    rules,
    reasons,
  };
}
