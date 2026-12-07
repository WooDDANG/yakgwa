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
  disclaimer: string;
}
