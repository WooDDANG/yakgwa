/**
 * 성분의 목적지 분류. 판정 전에 품목의 성분마다 목적지 법령 목록에서 어디에 드는지 한 번 정하고
 * (classify), 판정 규칙(verdict)이 그 결과를 입력으로 쓴다. 목록은 정책 원본의
 * `ingredient-classifications/<나라 코드>.json`에서 읽는다.
 */

/** 목록에 든 성분의 분류 코드. 일본 법령의 목록 구분을 따른다. */
export const classificationCodes = [
  "NARCOTIC",
  "PSYCHOTROPIC",
  "STIMULANT",
  "STIMULANT_RAW_MATERIAL",
  "OPIUM",
  "CANNABIS",
  "DESIGNATED_SUBSTANCE",
  "NO_QUANTITY_LIST",
  /** 목록을 검토했고 어느 목록에도 들지 않음을 확인한 성분 */
  "NOT_LISTED",
] as const;
export type ClassificationCode = (typeof classificationCodes)[number];

/** 향정신성의약품의 종별(1종~3종) */
export const psychotropicSchedules = ["P1", "P2", "P3"] as const;
export type PsychotropicSchedule = (typeof psychotropicSchedules)[number];

/** 분류의 근거 한 건. 정책 원본의 출처 ID와 그 안의 위치다. */
export interface ClassificationBasis {
  sourceId: string;
  locator: string;
}

/** 목록에 적힌 성분 하나의 분류 */
export interface ListedClassification {
  code: ClassificationCode;
  /** `PSYCHOTROPIC`일 때만 있다. */
  schedule: PsychotropicSchedule | null;
  basis: ClassificationBasis[];
}

/** WHO INN → 분류. 목적지 한 나라의 목록이다. 목록에 없는 성분은 분류할 수 없다. */
export type IngredientClassificationList = Record<string, ListedClassification>;

/** 판정 맥락에 들어가는 성분별 분류 결과. 목록에 없으면 `UNCLASSIFIABLE`이다. */
export interface IngredientClassification {
  ingredientId: string;
  whoInn: string;
  code: ClassificationCode | "UNCLASSIFIABLE";
  schedule: PsychotropicSchedule | null;
  basis: ClassificationBasis[];
}
