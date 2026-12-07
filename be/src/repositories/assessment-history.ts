import {
  storedAssessmentInput,
  storedAssessmentSnapshot,
} from "../entity/assessment-history.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { AssessmentHistoryRepository } from "../services/assessment-history.js";

/** 내부 값을 JSON 열에 쓸 값으로 바꾼다. undefined 필드는 저장하지 않는다. */
function jsonValue(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// 저장 당시 응답을 유지하기 위해 현재 판정 DTO로 다시 변환하지 않고, 형식만 확인한다.
// 형식이 깨진 기록은 null로 돌려주고, 어떻게 다룰지는 Service가 정한다.
function parseStoredSnapshot(result: Prisma.JsonValue) {
  const parsed = storedAssessmentSnapshot.safeParse(result);
  return parsed.success ? parsed.data : null;
}

function parseStoredInput(value: Prisma.JsonValue) {
  const parsed = storedAssessmentInput.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function createAssessmentHistoryRepository(
  prisma: PrismaClient
): AssessmentHistoryRepository {
  return {
    async save(sessionId, input, stored, traceId) {
      await prisma.assessmentHistory.create({
        data: {
          id: stored.historyId,
          sessionId,
          traceId,
          origin: stored.origin,
          destination: stored.destination,
          policyReleaseId: stored.policyVersion,
          assessedAt: new Date(stored.assessedAt),
          input: jsonValue(input),
          result: jsonValue(stored),
          evidence: jsonValue(stored.referenceSources),
        },
      });
    },
    async list(sessionId, limit, after) {
      const cursorDate = after && new Date(after.assessedAt);
      const records = await prisma.assessmentHistory.findMany({
        where: {
          sessionId,
          deletedAt: null,
          ...(after &&
            cursorDate && {
              OR: [
                { assessedAt: { lt: cursorDate } },
                { assessedAt: cursorDate, id: { lt: after.historyId } },
              ],
            }),
        },
        orderBy: [{ assessedAt: "desc" }, { id: "desc" }],
        take: limit,
        select: { id: true, assessedAt: true, result: true },
      });
      return records.map(({ id, assessedAt, result }) => ({
        position: { historyId: id, assessedAt: assessedAt.toISOString() },
        snapshot: parseStoredSnapshot(result),
      }));
    },
    async remove(sessionId, historyId) {
      const { count } = await prisma.assessmentHistory.updateMany({
        where: { id: historyId, sessionId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      return count === 1;
    },
    async find(sessionId, historyId) {
      const record = await prisma.assessmentHistory.findFirst({
        where: { id: historyId, sessionId, deletedAt: null },
        select: { result: true, input: true },
      });
      if (!record) return null;
      return {
        snapshot: parseStoredSnapshot(record.result),
        input: parseStoredInput(record.input),
      };
    },
  };
}
