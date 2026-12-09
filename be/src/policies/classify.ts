import type { AssessmentData } from "../entity/assessment.js";
import type { IngredientClassification } from "../entity/ingredient-classification.js";

/**
 * 분류 단계(classify): 품목의 성분마다 목적지 분류를 한 번 정한다. 목록 데이터는 정책 원본에서
 * 읽은 것(`data.ingredientClassificationList`)만 쓴다. 목적지의 목록이 없으면 분류 단계를 적용하지
 * 않으므로 빈 결과다. 성분의 WHO INN이 없으면(INN 미매핑) `UNCLASSIFIABLE`이다. INN이 있는데 목록에
 * 없는 성분은 `NOT_IN_LIST`이며 분류 단계가 판정을 바꾸지 않는다(목록이 아직 일부만 담고 있어 목록에
 * 없다는 것만으로 판단 보류로 보면 기존 판정이 퇴행한다. 목록은 성분 연결표(#456)에서 해석 필요 표시가 없는
 * 성분을 모두 담는다. 목록과 연결표의 일치는 `ingredient-classification.test.ts`가 지킨다).
 */
export function classifyIngredients(
  data: Pick<AssessmentData, "ingredients" | "ingredientClassificationList">
): IngredientClassification[] {
  const list = data.ingredientClassificationList;
  if (!list) return [];
  return data.ingredients.map(({ ingredientId, whoInn: rawInn }) => {
    const whoInn = rawInn ?? "";
    const hasInn = Boolean(whoInn.trim());
    const listed =
      hasInn && Object.hasOwn(list, whoInn) ? list[whoInn] : undefined;
    if (listed)
      return { ingredientId, whoInn, ...listed, basis: [...listed.basis] };
    return {
      ingredientId,
      whoInn,
      code: hasInn ? "NOT_IN_LIST" : "UNCLASSIFIABLE",
      schedule: null,
      basis: [],
    };
  });
}

/** 분류할 수 없는 성분이 있으면 그 품목은 판단 보류다. */
export function hasUnclassifiable(
  classifications: readonly IngredientClassification[]
) {
  return classifications.some(({ code }) => code === "UNCLASSIFIABLE");
}
