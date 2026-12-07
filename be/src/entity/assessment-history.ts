import { z } from "zod";
import type { AssessmentInput } from "./assessment.js";
import type {
  AssessedMedication,
  AssessedRule,
  AssessmentResult,
} from "./assessment-result.js";

export const historyPosition = z.object({
  historyId: z.uuid(),
  assessedAt: z.iso.datetime(),
});

export type HistoryPosition = z.output<typeof historyPosition>;

/** 재조회에 쓰는 당시 요청 입력(목적지는 스냅샷에 있다). */
export type HistoryInput = Omit<AssessmentInput, "destination">;

/** 조회 기록으로 저장하는 판정 스냅샷: 당시 정책 버전의 판정 결과와 조회 기록 정보 */
export interface AssessmentSnapshot extends AssessmentResult {
  historyId: string;
  origin: "KR";
  destination: string;
  assessedAt: string;
}

type StoredRule = Omit<AssessedRule, "nextAction"> & {
  nextAction?: string | null;
};

/**
 * 저장된 조회 기록의 판정 스냅샷. 저장 당시 응답을 그대로 돌려주므로,
 * 기준별 다음 행동이 생기기 전에 저장된 기록에는 rules[].nextAction이 없을 수 있다.
 */
export interface StoredAssessmentSnapshot extends Omit<
  AssessmentSnapshot,
  "medications"
> {
  medications: (Omit<AssessedMedication, "rules"> & { rules: StoredRule[] })[];
}

/** 조회 기록 상세: 당시 판정 스냅샷과 재조회에 쓰는 당시 요청 입력 */
export type HistoryDetail = StoredAssessmentSnapshot & { input: HistoryInput };

/** 조회 기록 목록의 한 건 */
export interface HistorySummary extends Pick<
  StoredAssessmentSnapshot,
  "historyId" | "origin" | "destination" | "assessedAt" | "policyVersion"
> {
  thumbnailUrl: string | null;
  medicationCount: number;
  items: Pick<
    AssessedMedication,
    "medicationId" | "productName" | "status" | "displayLabel"
  >[];
}

type SnapshotJson =
  | string
  | number
  | boolean
  | null
  | readonly SnapshotJson[]
  | { readonly [key: string]: SnapshotJson | undefined };

export interface AssessmentRecordInput {
  sessionId: string;
  userId?: string | null;
  origin: string;
  destination: string;
  policyReleaseId: string;
  traceId: string;
  input: SnapshotJson;
  result: SnapshotJson;
  evidence: SnapshotJson;
}

export interface AssessmentRecord extends AssessmentRecordInput {
  id: string;
  userId: string | null;
  assessedAt: Date;
  deletedAt: Date | null;
}

export interface DebugTrace {
  startedAt: Date;
  durationMs: number;
  outcome: string;
  events: readonly {
    stage: string;
    occurredAt: Date;
    durationMs: number;
    errorCode?: string | null;
  }[];
}

export interface DebugTraceRecord extends Omit<DebugTrace, "events"> {
  traceId: string;
  policyReleaseId: string;
}

export interface DebugTraceDetail extends DebugTraceRecord {
  events: (DebugTrace["events"][number] & { id: string; traceId: string })[];
}
