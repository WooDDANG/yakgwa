import { randomUUID } from "node:crypto";
import { silentLogger, type Logger } from "../config/logger.js";
import type { AssessmentInput } from "../entity/assessment.js";
import {
  historyPosition,
  type DebugTrace,
  type HistoryPosition,
} from "../entity/assessment-history.js";
import type { assessSelection } from "../policies/assessment.js";
import {
  recordDebugTrace,
  type DebugTraceWriter,
} from "./assessment-persistence.js";

type AssessmentResult = ReturnType<typeof assessSelection>;

/** 재조회에 쓰는 당시 요청 입력(목적지는 스냅샷에 있다). */
export type HistoryInput = Omit<AssessmentInput, "destination">;

export type AssessmentSnapshot = AssessmentResult & {
  historyId: string;
  origin: "KR";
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

function summarizeHistory(snapshot: StoredAssessmentSnapshot) {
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

export function createAssessmentHistory(
  repository: AssessmentHistoryRepository,
  debug?: DebugTraceWriter,
  logger: Logger = silentLogger
) {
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
            logger.warn({ traceId }, "판정 실행 추적을 저장하지 못했습니다");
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
      const input: Partial<AssessmentInput> = { ...record.input };
      delete input.destination;
      return { ...record.snapshot, input: input as HistoryInput };
    },
    remove(sessionId: string, historyId: string) {
      return repository.remove(sessionId, historyId);
    },
    async drainDebugWrites() {
      await Promise.allSettled(pendingDebugWrites);
    },
  };
}

export type AssessmentHistory = ReturnType<typeof createAssessmentHistory>;
