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

/** 재조회에 쓰는 당시 요청 입력(목적지는 스냅샷에 있다). */
export type HistoryInput = Omit<HistoryAssessment, "destination">;

export type AssessmentSnapshot = AssessmentResult & {
  historyId: string;
  origin: string;
  destination: string;
  assessedAt: string;
};

type AssessedMedication = AssessmentResult["medications"][number];
type StoredRule = Omit<AssessedMedication["rules"][number], "nextAction"> & {
  nextAction?: string | null;
};

/**
 * 저장된 조회 기록의 판정 스냅샷. 저장 당시 응답을 그대로 돌려주므로,
 * 기준별 다음 행동이 생기기 전에 저장된 기록에는 rules[].nextAction이 없을 수 있다.
 */
export type StoredAssessmentSnapshot = Omit<
  AssessmentSnapshot,
  "medications"
> & {
  medications: (Omit<AssessedMedication, "rules"> & { rules: StoredRule[] })[];
};

/** 조회 기록 상세: 당시 판정 스냅샷과 재조회에 쓰는 당시 요청 입력 */
export type HistoryDetail = StoredAssessmentSnapshot & { input: HistoryInput };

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
  ): Promise<StoredAssessmentSnapshot[]>;
  remove(sessionId: string, historyId: string): Promise<boolean>;
  find(sessionId: string, historyId: string): Promise<HistoryDetail | null>;
}

export function summarizeHistory(snapshot: StoredAssessmentSnapshot) {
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
