/** 카탈로그 원본의 품목 한 행(원본 품목 행). 카탈로그 적재본의 품목 행(CatalogEntry)으로 저장한다. */
export interface CatalogItem {
  itemCode: string;
  productName: string;
  manufacturer: string | null;
  permitStatus: string | null;
  prescriptionClassRaw: string | null;
  ingredientText: string | null;
  imageUrl?: string | null;
  /** 식약처 파생 필드. 식약처 정규화 CSV로 적재한 품목에만 있다. */
  mfds?: MfdsItemFields;
  /** 식약처 품목의 성분별 함량 행. 식약처 정규화 CSV로 적재한 품목에만 있다. */
  mfdsIngredients?: readonly MfdsIngredientRow[];
}

/** 제형 분류 값. 정책 `dosageForms`와 판정 입력 `medication.dosageForm`이 쓰는 값이다(ADR-0014). */
export const dosageFormClasses = [
  "tablet",
  "capsule",
  "injection",
  "oral_liquid",
  "topical",
  "powder_granule",
  "eye",
  "patch",
  "unknown",
  "pill",
  "vaginal",
  "nasal",
  "buccal",
  "sublingual",
  "troche",
  "suppository",
  "ear",
  "gum",
] as const;
export type DosageFormClass = (typeof dosageFormClasses)[number];

/** 외용제 24개 규칙 후보 제형 분류(식약처 `external_24_candidate=1`). 나머지 분류는 후보가 아니다. */
export const externalDosageFormClasses: readonly DosageFormClass[] = [
  "topical",
  "eye",
  "patch",
  "nasal",
  "ear",
];

export const unitTotalMethods = [
  "unit_with_weight",
  "per_quantity",
  "unit_without_weight",
  "unparsed",
] as const;

/** 식약처 품목에서 파생한 판정용 필드. 파생값마다 방법 열(`*Method`)이 있다. */
export interface MfdsItemFields {
  /** 전문/일반 구분. 값을 알 수 없으면 null */
  medicationClass: "PRESCRIPTION" | "OTC" | null;
  /** 한국 마약류 구분 원문(마약·향정·한외마약 등). 마약류가 아니면 null */
  narcoticKind: string | null;
  permitDate: Date | null;
  /** 허가 취소·취하·만료일. 정상 품목은 null */
  cancelDate: Date | null;
  unitTotalText: string | null;
  unitKind: string | null;
  /** 십진수 문자열 */
  unitTotalAmount: string | null;
  unitTotalUnit: string | null;
  unitTotalMethod: (typeof unitTotalMethods)[number];
  dosageFormClass: DosageFormClass;
  dosageFormMethod: string | null;
  external24Candidate: boolean;
  /** 성인 1일 최대량(십진수 문자열). 추출하지 못하면 모두 null이다. */
  maxDailyAmount: string | null;
  maxDailyUnit: string | null;
  maxDailyUnits: string | null;
  unitStrengthMg: string | null;
  maxDailyMethod: string;
}

/** 식약처 품목의 성분 한 행(품목 × 성분 코드 × 총량 순번) */
export interface MfdsIngredientRow {
  materialCode: string;
  totalAmountSequence: string;
  nameKr: string;
  amountText: string | null;
  /** 수치로 읽은 함량(십진수 문자열). 읽지 못하면 null */
  amountValue: string | null;
  unitKr: string | null;
  unit: string | null;
  nameEn: string | null;
  /** 염·수화물을 뺀 영문 기본명 */
  baseNameEn: string | null;
  /** 뺀 염 부분(hydrochloride 등) */
  saltSuffixEn: string | null;
  nameEnMethod: string;
}

/** 카탈로그 적재본 하나를 적재하는 입력. 같은 원본 해시의 적재본이 있으면 다시 쓰지 않는다. */
export interface CatalogImportInput {
  sourceLocation: string;
  sourceSha256: string;
  /** 원본을 낸 출처 기관 */
  provider: string;
  importedAt: Date;
  /** 품목기준코드별 품목 행 */
  items: ReadonlyMap<string, CatalogItem>;
}
