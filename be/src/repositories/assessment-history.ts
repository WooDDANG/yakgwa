import type { AssessmentInput } from "../entity/assessment.js";
import type { StoredAssessmentSnapshot } from "../entity/assessment-history.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { AssessmentHistoryRepository } from "../services/assessment-history.js";

/** 내부 값을 JSON 열에 쓸 값으로 바꾼다. undefined 필드는 저장하지 않는다. */
function jsonValue(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function snapshot(result: Prisma.JsonValue): StoredAssessmentSnapshot {
  // 저장 당시 응답을 유지하기 위해 현재 판정 DTO로 다시 변환하지 않는다.
  return result as unknown as StoredAssessmentSnapshot;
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
        select: { result: true },
      });
      return records.map(({ result }) => snapshot(result));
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
        snapshot: snapshot(record.result),
        input: record.input as unknown as AssessmentInput,
      };
    },
  };
}
