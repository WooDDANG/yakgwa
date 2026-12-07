import { randomUUID } from "node:crypto";
import type { AssessmentInput } from "../entity/assessment.js";
import {
  historyPosition,
  type AssessmentSnapshot,
  type DebugTrace,
  type HistoryDetail,
  type HistoryInput,
  type HistoryPosition,
  type HistorySummary,
  type StoredAssessmentSnapshot,
} from "../entity/assessment-history.js";
import type { AssessmentResult } from "../entity/assessment-result.js";
import {
  recordDebugTrace,
  type DebugTraceWriter,
} from "./assessment-persistence.js";

/** 조회 기록 Service가 저장소에 요구하는 저장 계약 */
export interface AssessmentHistoryRepository {
  save(
    sessionId: string,
    input: AssessmentInput,
    snapshot: AssessmentSnapshot,
    traceId: string
  ): Promise<void>;
  list(
    sessionId: string,
    limit: number,
    after?: HistoryPosition
  ): Promise<StoredAssessmentSnapshot[]>;
  remove(sessionId: string, historyId: string): Promise<boolean>;
  find(
    sessionId: string,
    historyId: string
  ): Promise<{
    snapshot: StoredAssessmentSnapshot;
    input: AssessmentInput;
  } | null>;
}

function summarizeHistory(snapshot: StoredAssessmentSnapshot): HistorySummary {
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

/** 조회 기록 Service의 계약 */
export interface AssessmentHistory {
  /** 판정 결과를 조회 기록으로 저장하고, 디버깅 DB가 있으면 실행 추적을 비동기로 남긴다. */
  record(
    sessionId: string,
    input: AssessmentInput,
    result: AssessmentResult,
    trace?: DebugTrace
  ): Promise<AssessmentSnapshot>;
  /** 커서가 형식에 맞지 않으면 invalid_cursor를 돌려준다. */
  list(
    sessionId: string,
    limit: number,
    cursor?: unknown
  ): Promise<
    | "invalid_cursor"
    | { histories: HistorySummary[]; nextPosition: HistoryPosition | null }
  >;
  find(sessionId: string, historyId: string): Promise<HistoryDetail | null>;
  remove(sessionId: string, historyId: string): Promise<boolean>;
  /** 진행 중인 실행 추적 저장이 끝날 때까지 기다린다. 종료할 때 쓴다. */
  drainDebugWrites(): Promise<void>;
}

export function createAssessmentHistory(
  repository: AssessmentHistoryRepository,
  debug?: DebugTraceWriter
): AssessmentHistory {
  const pendingDebugWrites = new Set<Promise<void>>();
  return {
    async record(
      sessionId: string,
      input: AssessmentInput,
      result: AssessmentResult,
      trace?: DebugTrace
    ): Promise<AssessmentSnapshot> {
      const snapshot: AssessmentSnapshot = {
        ...result,
        historyId: randomUUID(),
        origin: "KR",
        destination: input.destination,
        assessedAt: new Date().toISOString(),
      };
      const traceId = randomUUID();
      await repository.save(sessionId, input, snapshot, traceId);
      if (debug && trace) {
        const write = recordDebugTrace(
          debug,
          { traceId, policyReleaseId: snapshot.policyVersion },
          trace
        ).then(({ status }) => {
          if (status === "unavailable")
            console.warn("판정 실행 추적 저장 실패", traceId);
        });
        pendingDebugWrites.add(write);
        void write.then(() => pendingDebugWrites.delete(write));
      }
      return snapshot;
    },
    async list(sessionId: string, limit: number, cursor?: unknown) {
      const after =
        cursor === undefined ? undefined : historyPosition.safeParse(cursor);
      if (after && !after.success) return "invalid_cursor" as const;
      const snapshots = await repository.list(
        sessionId,
        limit + 1,
        after?.data
      );
      const histories = snapshots.slice(0, limit).map(summarizeHistory);
      const last = histories.at(-1);
      const nextPosition: HistoryPosition | null =
        snapshots.length > limit && last
          ? { assessedAt: last.assessedAt, historyId: last.historyId }
          : null;
      return { histories, nextPosition };
    },
    async find(
      sessionId: string,
      historyId: string
    ): Promise<HistoryDetail | null> {
      const record = await repository.find(sessionId, historyId);
      if (!record) return null;
      // 목적지는 스냅샷에 있으므로 당시 요청 입력에서는 뺀다. 답이 없던 요청은 answers 없이 돌려준다.
      const { medications, answers } = record.input;
      const input: HistoryInput =
        answers === undefined ? { medications } : { medications, answers };
      return { ...record.snapshot, input };
    },
    remove(sessionId: string, historyId: string) {
      return repository.remove(sessionId, historyId);
    },
    async drainDebugWrites() {
      await Promise.allSettled(pendingDebugWrites);
    },
  };
}
