// 판정 상태 코드(DecisionStatus). 의미와 표시 라벨은 GLOSSARY.md를 따른다.
export type DecisionStatus =
  "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";

/** 상태별 개수처럼 품목의 displayLabel이 없을 때 쓰는 GLOSSARY.md의 표시 라벨 */
export const decisionStatusLabels: Record<DecisionStatus, string> = {
  PROHIBITED: "반입 금지",
  UNKNOWN: "판단 보류",
  APPROVAL_REQUIRED: "조건 확인",
  NO_RESTRICTION_FOUND: "제한 미발견",
};

// 판정 근거로 쓴 공식 출처의 위치
export type Evidence = {
  url: string;
  locator: string;
  authority?: string;
  checkedOn?: string;
};

/** 판정 요청의 품목. 수량을 모르면 quantity·unit을 보내지 않는다. */
export type AssessmentRequestItem = {
  medicationId: string;
  quantity?: number;
  unit?: string;
};

type Contribution = {
  medicationId: string;
  amount: string | null;
  unit: string | null;
};

// BE 판정 응답(`POST /api/assessments`)과 조회 기록 스냅샷의 형태를 따른다.
export type AssessmentResult = {
  historyId?: string;
  origin?: string;
  destination?: string;
  assessedAt?: string;
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  referenceSources: Evidence[];
  medications: {
    medicationId: string;
    productName: string;
    medicationDataVersion: string;
    imageUrl: string | null;
    status: DecisionStatus;
    displayLabel: string;
    reason: string;
    rules: {
      id: string;
      evidence: Evidence[];
      status: DecisionStatus;
      displayLabel: string;
      reason: string;
    }[];
    nextAction: string;
  }[];
  counts: Record<DecisionStatus, number>;
  ingredientTotals: {
    whoInn: string;
    amount: string | null;
    unit: string | null;
    knownSubtotal: string | null;
    contributions: Contribution[];
  }[];
  ingredientDecisions: {
    ruleId: string;
    whoInn: string;
    status: DecisionStatus;
    displayLabel: string;
    maximum: string;
    unit: string;
    knownSubtotal: string | null;
    contributions: Contribution[];
  }[];
  questions: unknown[];
  disclaimer: string;
};
