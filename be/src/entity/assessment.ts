import type { CountryCoverage } from "./coverage.js";
import type {
  DestinationClassesByCountry,
  DestinationClassTarget,
} from "./destination-class.js";
import type {
  EvidenceGrade,
  QuoteLocation,
  QuoteVerification,
} from "./evidence-quote.js";
import type { IngredientClassificationList } from "./ingredient-classification.js";
import type { NextActions } from "./regulation.js";

export const assessmentDisclaimer =
  "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다.";

// FE가 이미 보여 주는 disclaimer 앞에 붙여 응답 계약을 바꾸지 않고 알린다.
export const policyChangedNotice =
  "판단 기준이 갱신되어 최신 기준으로 다시 판정했습니다.";

export interface AssessmentMedication {
  medicationId: string;
  quantity?: number;
  unit?: string;
}

/** 예전 추가 질문 종류. 지금은 Input Registry 필드 `medication.dailyDose`이고, 예전 질문 ID의 답과 조회 기록에만 남는다. */
export const travelerDailyDoseKind = "TRAVELER_DAILY_DOSE";

/** Input Registry 필드의 값 종류 */
export const inputFieldKinds = ["quantity", "boolean", "enum", "date"] as const;

export const followUpQuestionStates = [
  "AWAITING_ANSWER",
  "ANSWERED",
  "DONT_KNOW",
] as const;

/** 추가 질문의 답이 지켜야 하는 제약. Input Registry 필드의 제약을 품목에 맞게 채운 값이다. */
export interface FollowUpQuestionConstraints {
  /** quantity 답의 단위 */
  unit?: string;
  /** quantity 답이 넘어야 하는 값(초과) */
  exclusiveMinimum?: number;
  /** enum 답에서 고를 수 있는 값 */
  values?: string[];
}

/** 판정 엔진이 적용 기준과 Input Registry 필드에서 만든 추가 질문(ADR-0008) */
export interface FollowUpQuestion {
  /** 품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>` */
  questionId: string;
  /** Input Registry의 필드 ID */
  fieldId: string;
  kind: (typeof inputFieldKinds)[number];
  /** 질문이 딸린 품목. 여행 전체 질문(예: 입국 예정일)이면 null이다. */
  medicationId: string | null;
  /** 이 답을 요구하는 기준 ID */
  ruleIds: string[];
  /** quantity 질문의 단위(`constraints.unit`과 같다). 기존 FE 호환을 위해 함께 준다. */
  unit?: string;
  constraints: FollowUpQuestionConstraints;
  state: (typeof followUpQuestionStates)[number];
  /** BE가 주는 질문 문구. FE는 그대로 보여 준다. */
  prompt: string;
}

/** quantity 질문의 답 값. 단위를 주면 질문의 `constraints.unit`과 같아야 쓴다. */
export interface QuantityAnswerValue {
  amount: number;
  unit?: string;
}

/**
 * 추가 질문의 답 값. 질문의 kind에 따라 모양이 다르다.
 * - quantity: `{ amount, unit? }`
 * - boolean: `true`·`false`
 * - enum: `constraints.values` 중 하나(문자열)
 * - date: `YYYY-MM-DD`(문자열)
 */
export type FollowUpAnswerValue = QuantityAnswerValue | boolean | string;

/** 추가 질문에 대한 여행자의 답. 값을 주거나 모름으로 답한다. */
export type FollowUpAnswer =
  | { questionId: string; value: FollowUpAnswerValue }
  | { questionId: string; dontKnow: true };

/** 여행 정보. 지금은 판정에 쓰지 않고 조회 기록에 함께 저장해 다시 열 때 보여 준다. */
export interface AssessmentTrip {
  purpose: string;
  /** YYYY-MM-DD */
  startDate: string;
  stayDays: number;
}

export interface AssessmentInput {
  destination: string;
  medications: AssessmentMedication[];
  answers?: FollowUpAnswer[];
  trip?: AssessmentTrip;
}

/** 성분 함량: 기준 수량(basis)당 성분량. 함량을 확인하지 못했으면 amount가 null이다. */
export interface IngredientStrength {
  whoInn: string;
  amount: string | null;
  amountUnit: string | null;
  basisQuantity: string;
  basisUnit: string;
}

/** 검토 품목 데이터의 성분 한 건 */
export interface MedicationIngredient extends IngredientStrength {
  ingredientId: string;
  /** 성분 함유 비율(%). 검토 품목 데이터에 없으면 없다. */
  percentage?: string | null;
  /**
   * 표시된 염 형태(식약처 `salt_suffix_en`. 예: hydrochloride). 염 없이 유리 염기로 표시된 성분은 없다.
   * 함유 비율을 유리 염기로 환산하는 규칙(`concentration_limit`의 `calculation`)이 환산계수를 고를 때 쓴다.
   */
  saltForm?: string | null;
}

/** 기준의 공식 근거 한 건 */
export interface RuleEvidence {
  url: string;
  locator: string;
  authority?: string;
  checkedOn?: string;
  /** 원문 인용문. 원문 스냅샷에 실제로 있는 문장이다. 없으면 인용 없이 출처 위치만 있다. */
  quote?: string;
  /** 인용문의 원문 위치(파일·줄 또는 조문 locator) */
  quoteLocation?: QuoteLocation;
  /** 근거 등급(법률 > 정령 > 성령 > 告示·통지 > 안내문 > 참고) */
  grade?: EvidenceGrade;
  /** 인용문의 한국어 번역 */
  translation?: string;
  /** 인용문의 원문 대조 결과 */
  quoteVerification?: QuoteVerification;
}

/** 정책 버전에 담긴 기준(규정 버전) 한 건 */
export interface AssessmentRule {
  id: string;
  type: string;
  parameters: unknown;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  targetType: "ALL" | "INGREDIENTS" | "MEDICATION_CLASS" | "DESTINATION_CLASS";
  targetMedicationClass: "OTC" | "PRESCRIPTION" | null;
  /** 대상 유형이 DESTINATION_CLASS일 때 고르는 목적지 분류 */
  targetDestinationClass?: DestinationClassTarget | null;
  targetIngredientIds: string[];
  evidence: RuleEvidence[];
  /** 기준이 판정 상태별로 정한 다음 행동. 없으면 상태별 고정 문구를 쓴다. */
  nextActions?: NextActions;
}

export interface AssessmentData {
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  productName: string;
  imageUrl?: string | null;
  medicationClass: "OTC" | "PRESCRIPTION";
  /** 품목 버전의 제형(예: 연고제). 확인하지 못했으면 없다. */
  dosageForm?: string | null;
  /** 품목 버전의 허가 1일 최대 복용량. 확인하지 못했으면 없다. */
  maxDaily?: { quantity: string; unit: string } | null;
  /** 품목 제제 1단위(정·캡슐 1개 등)의 총중량. 확인하지 못했으면 없다. 단위가 질량이 아니면(mL 등) 분모로 쓸 수 없다. */
  unitTotal?: { amount: string; unit: string } | null;
  /** 품목의 나라별 목적지 분류 */
  destinationClasses?: DestinationClassesByCountry | null;
  /** 판정 목적지에서의 목적지 분류. 그 나라를 검토하지 않았으면 UNREVIEWED다. */
  destinationClass: DestinationClassTarget;
  ingredients: MedicationIngredient[];
  rules: AssessmentRule[];
  /** 정책 버전에 적은 판정 목적지의 성분 분류 목록. 목록이 없으면 분류 단계를 적용하지 않는다. */
  ingredientClassificationList?: IngredientClassificationList | null;
  /** 정책 버전에 적은 판정 목적지의 영역별 coverage. 적지 않은 영역은 UNSUPPORTED로 본다. */
  coverage?: Partial<CountryCoverage>;
}

export interface AssessmentSelection {
  input: AssessmentMedication;
  data: AssessmentData;
}

export type AssessmentPolicy = Pick<
  AssessmentData,
  | "policyVersion"
  | "policyCommitSha"
  | "reviewedOn"
  | "rules"
  | "coverage"
  | "ingredientClassificationList"
>;

export type AssessmentMedicationData = Omit<
  AssessmentData,
  keyof AssessmentPolicy
>;

export interface AssessmentBatch {
  policy: AssessmentPolicy;
  /** UUID 조회 키는 소문자로 통일한다. 요청의 품목 ID는 보존한다. */
  medications: ReadonlyMap<string, AssessmentMedicationData>;
}
