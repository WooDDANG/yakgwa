import type {
  AssessmentRule,
  FollowUpQuestion,
  RuleEvidence,
} from "./assessment.js";
import type { AssessmentCoverage } from "./coverage.js";
import type { DecisionLabel, DecisionStatus } from "./decision-status.js";

/** 품목 한 줄이 성분 합계에 더한 양. 환산하지 못했으면 원래 단위로 둔다. */
export interface IngredientContribution {
  medicationId: string;
  amount: string | null;
  unit: string | null;
}

/** 같은 성분(WHO INN)의 품목 합계. 한 품목이라도 양을 모르면 amount가 null이다. */
export interface IngredientTotal {
  whoInn: string;
  amount: string | null;
  unit: string | null;
  /** 양을 아는 품목만 더한 값 */
  knownSubtotal: string | null;
  contributions: IngredientContribution[];
}

/** 성분량 기준을 성분 합계에 적용한 판정 */
export interface IngredientDecision {
  ruleId: string;
  whoInn: string;
  status: DecisionStatus;
  displayLabel: DecisionLabel;
  maximum: string;
  unit: string;
  knownSubtotal: string | null;
  contributions: IngredientContribution[];
}

/** 품목에 적용한 기준 한 건의 판정 */
export interface AssessedRule extends Omit<AssessmentRule, "nextActions"> {
  status: DecisionStatus;
  displayLabel: DecisionLabel;
  reason: string;
  /** 이 기준이 판정 상태에 대해 정한 다음 행동. 없으면 null이다. */
  nextAction: string | null;
}

export const requiredProcedureTypes = [
  "IMPORT_CONFIRMATION",
  "NARCOTICS_IMPORT_PERMIT",
  "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT",
  "DOCTOR_CERTIFICATE",
] as const;

/**
 * 필요 절차의 긴급도 순서. 앞일수록 오래 걸려 먼저 준비해야 한다.
 * 허가(마약·각성제 원료) > 수입확인증 > 의사 증명서.
 */
export const requiredProcedureUrgency = [
  "NARCOTICS_IMPORT_PERMIT",
  "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT",
  "IMPORT_CONFIRMATION",
  "DOCTOR_CERTIFICATE",
] as const satisfies readonly (typeof requiredProcedureTypes)[number][];

/** 긴급도 순번. 작을수록 긴급하다. 필요 절차가 없으면 가장 뒤다. */
export function procedureUrgencyRank(
  type: (typeof requiredProcedureTypes)[number] | undefined
) {
  const index =
    type === undefined ? -1 : requiredProcedureUrgency.indexOf(type);
  // 긴급도 목록에 없는 유형은 필요 절차가 없는 것과 같이 맨 뒤로 둔다.
  return index === -1 ? requiredProcedureUrgency.length : index;
}

export interface RequiredProcedure {
  type: (typeof requiredProcedureTypes)[number];
  guidance: string;
  basis: { ruleId: string; evidence: RuleEvidence[] }[];
}

/** 품목 한 줄의 판정 */
export interface AssessedMedication {
  medicationId: string;
  medicationDataVersion: string;
  productName: string;
  imageUrl: string | null;
  status: DecisionStatus;
  displayLabel: DecisionLabel;
  reason: string;
  rules: AssessedRule[];
  nextAction: string;
  requiredProcedures: RequiredProcedure[];
}

/**
 * 적용 범위: 판정이 다루는 반입 방식(본인 사용, 직접 휴대, 입국 시점)과 다루지 않는 방식(#256).
 * 목적지마다 다를 수 있어 BE가 판정 결과에 담는다.
 */
export interface AssessmentScope {
  /** 판정이 다루는 범위. 화면은 순서대로 나열한다. */
  included: string[];
  /** 판정을 적용할 수 없는 반입 방식과 그런 여행자가 할 일 */
  excluded: string;
}

/** 다품목 반입 판정 결과. 한 정책 버전으로 계산한다. */
export interface AssessmentResult {
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  referenceSources: RuleEvidence[];
  medications: AssessedMedication[];
  counts: Record<DecisionStatus, number>;
  ingredientTotals: IngredientTotal[];
  ingredientDecisions: IngredientDecision[];
  questions: FollowUpQuestion[];
  /** 판정 목적지의 영역별 coverage와 판정 한계 */
  coverage: AssessmentCoverage;
  /** 판정 목적지의 적용 범위 */
  scope: AssessmentScope;
  disclaimer: string;
}
