import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type {
  AssessmentHistory,
  AssessmentSnapshot,
  HistoryAssessment,
} from "../services/assessment-history.js";

function jsonObject(value: object): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}

function snapshot(result: Prisma.JsonValue): AssessmentSnapshot {
  // 저장 당시 응답을 유지하기 위해 현재 판정 DTO로 다시 변환하지 않는다.
  return result as unknown as AssessmentSnapshot;
}

export function createAssessmentHistoryRepository(
  prisma: PrismaClient
): AssessmentHistory {
  return {
    async record(sessionId, input, result) {
      const historyId = randomUUID();
      const assessedAt = new Date();
      const origin = "KR";
      const stored = {
        ...result,
        historyId,
        origin,
        destination: input.destination,
        assessedAt: assessedAt.toISOString(),
      };
      await prisma.assessmentHistory.create({
        data: {
          id: historyId,
          sessionId,
          traceId: randomUUID(),
          origin,
          destination: input.destination,
          policyReleaseId: result.policyVersion,
          assessedAt,
          input: jsonObject(input),
          result: jsonObject(stored),
          evidence: result.referenceSources,
        },
      });
      return stored;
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
      // 목적지는 스냅샷에 있으므로, 나머지 요청 입력(수량·단위 등)을 그대로 돌려준다.
      const stored = record.input as unknown as HistoryAssessment;
      const input: Partial<HistoryAssessment> = { ...stored };
      delete input.destination;
      return {
        ...snapshot(record.result),
        input: input as Omit<HistoryAssessment, "destination">,
      };
    },
  };
}
