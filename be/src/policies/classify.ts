import type { AssessmentData } from "../entity/assessment.js";
import type { IngredientClassification } from "../entity/ingredient-classification.js";

/**
 * 분류 단계(classify): 품목의 성분마다 목적지 분류를 한 번 정한다. 목록 데이터는 정책 원본에서
 * 읽은 것(`data.ingredientClassificationList`)만 쓴다. 목적지의 목록이 없으면 분류 단계를 적용하지
 * 않으므로 빈 결과다. 목록이 있는데 성분이 거기 없으면(INN 미매핑 등) `UNCLASSIFIABLE`이다.
 */
export function classifyIngredients(
  data: Pick<AssessmentData, "ingredients" | "ingredientClassificationList">
): IngredientClassification[] {
  const list = data.ingredientClassificationList;
  if (!list) return [];
  return data.ingredients.map(({ ingredientId, whoInn }) => {
    const listed = Object.hasOwn(list, whoInn) ? list[whoInn] : undefined;
    return listed
      ? { ingredientId, whoInn, ...listed, basis: [...listed.basis] }
      : {
          ingredientId,
          whoInn,
          code: "UNCLASSIFIABLE",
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
