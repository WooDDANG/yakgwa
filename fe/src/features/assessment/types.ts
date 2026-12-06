// 판정 상태 코드(DecisionStatus). 의미와 표시 라벨은 GLOSSARY.md를 따른다.
export type DecisionStatus =
  "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";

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

/**
 * 추가 질문의 답. 본인 1일 복용량은 반입 수량과 같은 단위의 0보다 큰 수이고,
 * 모름이면 `dontKnow`를 보낸다.
 */
export type FollowUpAnswer =
  | { questionId: string; value: { amount: number } }
  | { questionId: string; dontKnow: true };

/** 판정 요청(`POST /api/assessments`)의 목적지와 약 목록, 추가 질문의 답 */
export type AssessmentRequest = {
  destination: string;
  medications: AssessmentRequestItem[];
  answers?: FollowUpAnswer[];
};

/** 추가 질문의 상태. 답변 대기는 질문의 상태이고 판정 상태가 아니다. */
export type FollowUpQuestionState =
  "AWAITING_ANSWER" | "ANSWERED" | "DONT_KNOW";

/** 적용 기준이 요구해 BE가 품목별로 묻는 추가 질문. `prompt`는 그대로 보여 준다. */
export type FollowUpQuestion = {
  questionId: string;
  kind: "TRAVELER_DAILY_DOSE";
  medicationId: string;
  ruleIds: string[];
  unit: string;
  state: FollowUpQuestionState;
  prompt: string;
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
  questions: FollowUpQuestion[];
  disclaimer: string;
};
