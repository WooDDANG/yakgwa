import type {
  AssessmentMedication,
  FollowUpAnswer,
} from "../entity/assessment.js";
import type { assessSelection } from "../policies/assessment.js";

type AssessmentResult = ReturnType<typeof assessSelection>;

export interface HistoryAssessment {
  destination: string;
  medications: AssessmentMedication[];
  /** 추가 질문의 답. 재조회가 같은 판정을 재현하도록 요청 입력과 함께 보존한다. */
  answers?: FollowUpAnswer[];
}

export type AssessmentSnapshot = AssessmentResult & {
  historyId: string;
  origin: string;
  destination: string;
  assessedAt: string;
};

export interface HistoryPosition {
  assessedAt: string;
  historyId: string;
}

export interface AssessmentHistory {
  record(
    sessionId: string,
    input: HistoryAssessment,
    result: AssessmentResult
  ): Promise<AssessmentSnapshot>;
  list(
    sessionId: string,
    limit: number,
    after?: HistoryPosition
  ): Promise<AssessmentSnapshot[]>;
  remove(sessionId: string, historyId: string): Promise<boolean>;
  find(
    sessionId: string,
    historyId: string
  ): Promise<AssessmentSnapshot | null>;
}

export function summarizeHistory(snapshot: AssessmentSnapshot) {
  const {
    historyId,
    origin,
    destination,
    assessedAt,
    policyVersion,
    medications,
  } = snapshot;
  return {
    historyId,
    origin,
    destination,
    assessedAt,
    policyVersion,
    thumbnailUrl:
      medications.find(({ imageUrl }) => imageUrl)?.imageUrl ?? null,
    medicationCount: medications.length,
    items: medications.map(
      ({ medicationId, productName, status, displayLabel }) => ({
        medicationId,
        productName,
        status,
        displayLabel,
      })
    ),
  };
}
