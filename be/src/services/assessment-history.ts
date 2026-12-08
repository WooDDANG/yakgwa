import { randomUUID } from "node:crypto";
import { silentLogger, type Logger } from "../config/logger.js";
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

export interface DebugTraceWriter {
  record(
    traceId: string,
    policyReleaseId: string,
    trace: DebugTrace
  ): Promise<unknown>;
}

/** 조회 기록 Service가 저장소에 요구하는 저장 계약 */
export interface AssessmentHistoryRepository {
  save(
    sessionId: string,
    input: AssessmentInput,
    snapshot: AssessmentSnapshot,
    traceId: string
  ): Promise<void>;
  /** 형식이 깨진 기록은 snapshot이 null이다. 위치는 다음 페이지를 이어 읽는 데 쓴다. */
  list(
    sessionId: string,
    limit: number,
    after?: HistoryPosition
  ): Promise<
    { position: HistoryPosition; snapshot: StoredAssessmentSnapshot | null }[]
  >;
  remove(sessionId: string, historyId: string): Promise<boolean>;
  /** 형식이 깨진 판정 스냅샷이나 요청 입력은 null이다. */
  find(
    sessionId: string,
    historyId: string
  ): Promise<{
    snapshot: StoredAssessmentSnapshot | null;
    input: AssessmentInput | null;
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
  debug?: DebugTraceWriter,
  logger: Logger = silentLogger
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
      // 세션 ID는 남기지 않는다. 조회 기록 ID와 추적 ID로 기록을 찾는다.
      logger.debug(
        { historyId: snapshot.historyId, traceId },
        "조회 기록 저장 완료"
      );
      if (debug && trace) {
        const write = Promise.resolve()
          .then(() => debug.record(traceId, snapshot.policyVersion, trace))
          .then(
            () => undefined,
            () => {
              logger.warn({ traceId }, "판정 실행 추적을 저장하지 못했습니다");
            }
          );
        pendingDebugWrites.add(write);
        void write.then(() => pendingDebugWrites.delete(write));
      }
      return snapshot;
    },
    async list(sessionId: string, limit: number, cursor?: unknown) {
      const after =
        cursor === undefined ? undefined : historyPosition.safeParse(cursor);
      if (after && !after.success) {
        logger.info("조회 기록 목록의 커서가 올바르지 않습니다");
        return "invalid_cursor" as const;
      }
      const records = await repository.list(sessionId, limit + 1, after?.data);
      const page = records.slice(0, limit);
      // 형식이 깨진 기록은 목록에서 건너뛴다. 다음 위치는 건너뛴 기록까지 포함해 정한다.
      const broken = page.filter(({ snapshot }) => snapshot === null);
      if (broken.length) {
        logger.warn(
          { historyIds: broken.map(({ position }) => position.historyId) },
          "형식이 깨진 조회 기록을 목록에서 건너뜁니다"
        );
      }
      const histories = page.flatMap(({ snapshot }) =>
        snapshot ? [summarizeHistory(snapshot)] : []
      );
      const nextPosition: HistoryPosition | null =
        records.length > limit ? (page.at(-1)?.position ?? null) : null;
      logger.debug(
        { count: histories.length, hasNext: nextPosition !== null },
        "조회 기록 목록 조회 완료"
      );
      return { histories, nextPosition };
    },
    async find(
      sessionId: string,
      historyId: string
    ): Promise<HistoryDetail | null> {
      const record = await repository.find(sessionId, historyId);
      logger.debug(
        { historyId, found: record !== null },
        "조회 기록 조회 완료"
      );
      if (!record) return null;
      // 형식이 깨진 기록은 재조회 입력으로 쓰이지 않도록 없는 기록으로 다룬다.
      if (!record.snapshot || !record.input) {
        logger.warn(
          {
            historyId,
            brokenSnapshot: !record.snapshot,
            brokenInput: !record.input,
          },
          "형식이 깨진 조회 기록은 보여 주지 않습니다"
        );
        return null;
      }
      // 목적지는 스냅샷에 있으므로 당시 요청 입력에서는 뺀다. 답이 없던 요청은 answers 없이 돌려준다.
      const { medications, answers } = record.input;
      const input: HistoryInput =
        answers === undefined ? { medications } : { medications, answers };
      return { ...record.snapshot, input };
    },
    async remove(sessionId: string, historyId: string) {
      const removed = await repository.remove(sessionId, historyId);
      logger.debug({ historyId, removed }, "조회 기록 삭제 처리 완료");
      return removed;
    },
    async drainDebugWrites() {
      await Promise.allSettled(pendingDebugWrites);
    },
  };
}
