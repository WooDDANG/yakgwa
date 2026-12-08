import type {
  IngredientLinkResolution,
  IngredientLinkTable,
} from "../entity/ingredient-link.js";

/**
 * 식약처 원료코드를 연결표에서 찾는다. 연결표에 없으면 "제한 없음"이 아니라 판단 보류(`UNLINKED`)다.
 * 광학 이성질체로 이은 연결이 하나라도 있으면 해석이므로 판단 보류(`INTERPRETED`)다.
 * `hold`가 true이면 `substanceIds`를 분류에 쓰지 않고 검토 근거로만 본다.
 */
export function resolveIngredientLink(
  table: IngredientLinkTable | null | undefined,
  mCode: string
): IngredientLinkResolution {
  const ingredient =
    table && Object.hasOwn(table.ingredients, mCode)
      ? table.ingredients[mCode]
      : undefined;
  if (!ingredient || ingredient.links.length === 0) {
    return { status: "UNLINKED", hold: true, substanceIds: [] };
  }
  const substanceIds = [
    ...new Set(ingredient.links.map(({ substanceId }) => substanceId)),
  ].sort((a, b) => a - b);
  return ingredient.links.some(({ interpretation }) => interpretation)
    ? { status: "INTERPRETED", hold: true, substanceIds }
    : { status: "LINKED", hold: false, substanceIds };
}

/** 물질 하나로 모이는 원료코드(오름차순). 같은 성분의 여러 원료코드가 한 물질로 모이는지 볼 때 쓴다. */
export function mCodesOfSubstance(
  table: IngredientLinkTable,
  substanceId: number
): string[] {
  return Object.entries(table.ingredients)
    .filter(([, { links }]) =>
      links.some((link) => link.substanceId === substanceId)
    )
    .map(([mCode]) => mCode)
    .sort();
}
