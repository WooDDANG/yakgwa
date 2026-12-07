/**
 * 목적지 분류(GLOSSARY): 목적지 국가 법령상 품목이 드는 분류. 사람이 품목마다 검토해
 * 검토 품목 데이터에 나라별로 적는다. 일본은 毒薬·劇薬·処方箋医薬品이면 처방약 범주다.
 */
export const destinationClasses = ["PRESCRIPTION_CATEGORY", "OTHER"] as const;
export type DestinationClass = (typeof destinationClasses)[number];

/** 나라 코드(ISO 3166-1 alpha-2) 형식 */
export const countryCodePattern = /^[A-Z]{2}$/;

/** 나라 코드 → 목적지 분류. 적지 않은 나라는 검토하지 않은 것이다. */
export type DestinationClassesByCountry = Partial<
  Record<string, DestinationClass>
>;

/** 규정이 대상으로 고를 수 있는 목적지 분류. 검토하지 않은 품목도 따로 고른다. */
export const destinationClassTargets = [
  ...destinationClasses,
  "UNREVIEWED",
] as const;
export type DestinationClassTarget = (typeof destinationClassTargets)[number];

/** 품목의 목적지 분류. 그 나라를 검토하지 않았으면 UNREVIEWED다. */
export function destinationClassFor(
  classes: DestinationClassesByCountry | null | undefined,
  countryCode: string | undefined
): DestinationClassTarget {
  return (countryCode && classes?.[countryCode]) || "UNREVIEWED";
}
