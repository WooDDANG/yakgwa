/**
 * 성분의 목적지 분류. 판정 전에 품목의 성분마다 목적지 법령 목록에서 어디에 드는지 한 번 정하고
 * (classify), 판정 규칙(verdict)이 그 결과를 입력으로 쓴다. 목록은 정책 원본의
 * `ingredient-classifications/<나라 코드>.json`에서 읽는다.
 */

/**
 * 분류 코드. 일본 규제 목록 DB(`control_categories`)의 코드를 그대로 쓴다.
 * N 마약, N_DEEMED 마약으로 보는 물질(정령 제6조), P 향정신성의약품, S 각성제, SRM 각성제 원료,
 * C 대마, O 아편, DS 지정약물. `NOT_LISTED`는 DB 분류가 아니라, 목록을 검토해 어느 목록에도 들지 않음을
 * 확인한 성분의 표시다.
 */
export const classificationCodes = [
  "N",
  "N_DEEMED",
  "P",
  "S",
  "SRM",
  "C",
  "O",
  "DS",
  "NOT_LISTED",
] as const;
export type ClassificationCode = (typeof classificationCodes)[number];

/** 향정신성의약품의 종별. DB `psychotropic_schedules`의 코드(P1 1종, P2 2종, P3 3종)다. */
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
  /** `P`일 때만 있다. */
  schedule: PsychotropicSchedule | null;
  basis: ClassificationBasis[];
}

/** WHO INN → 분류. 목적지 한 나라의 목록이다. */
export type IngredientClassificationList = Record<string, ListedClassification>;

/**
 * 판정 맥락에 들어가는 성분별 분류 결과. WHO INN이 없으면 `UNCLASSIFIABLE`(판단 보류), INN이 있는데
 * 목록에 없으면 `NOT_IN_LIST`(분류 단계가 판정을 바꾸지 않음)다.
 */
export interface IngredientClassification {
  ingredientId: string;
  whoInn: string;
  code: ClassificationCode | "NOT_IN_LIST" | "UNCLASSIFIABLE";
  schedule: PsychotropicSchedule | null;
  basis: ClassificationBasis[];
}
