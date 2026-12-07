import type {
  AssessmentRecord,
  AssessmentRecordInput,
} from "../entity/assessment-history.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";

export function createAssessmentRepository(db: PrismaClient) {
  return {
    record: ({
      input,
      result,
      evidence,
      ...record
    }: AssessmentRecordInput): Promise<AssessmentRecord> =>
      db.assessmentHistory.create({
        data: {
          ...record,
          input: input ?? Prisma.JsonNull,
          result: result ?? Prisma.JsonNull,
          evidence: evidence ?? Prisma.JsonNull,
        },
      }),
    listOwned: (userId: string): Promise<AssessmentRecord[]> =>
      db.assessmentHistory.findMany({
        where: { userId, deletedAt: null },
        orderBy: [{ assessedAt: "desc" }, { id: "desc" }],
      }),
    findOwned: (userId: string, id: string): Promise<AssessmentRecord | null> =>
      db.assessmentHistory.findUnique({
        where: { id, userId, deletedAt: null },
      }),
    async softDelete(userId: string, id: string) {
      const { count } = await db.assessmentHistory.updateMany({
        where: { id, userId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      return count === 1;
    },
    listForReview: (
      reviewerId: string,
      filterUserId?: string
    ): Promise<AssessmentRecord[] | null> =>
      db.$transaction(async (tx) => {
        const grant = await tx.accessGrant.findUnique({
          where: { userId: reviewerId, revokedAt: null },
        });
        if (!grant) return null;

        const histories = await tx.assessmentHistory.findMany({
          where: { userId: filterUserId },
          orderBy: [{ assessedAt: "desc" }, { id: "desc" }],
        });
        await tx.historyAccessAudit.create({
          data: { action: "LIST", reviewerId, filterUserId },
        });
        return histories;
      }),
    findForReview: (
      reviewerId: string,
      where: { id: string } | { traceId: string }
    ): Promise<AssessmentRecord | null> =>
      db.$transaction(async (tx) => {
        const grant = await tx.accessGrant.findUnique({
          where: { userId: reviewerId, revokedAt: null },
        });
        if (!grant) return null;

        const history = await tx.assessmentHistory.findUnique({
          where,
        });
        if (history) {
          await tx.historyAccessAudit.create({
            data: {
              action: "DETAIL",
              reviewerId,
              assessmentHistoryId: history.id,
            },
          });
        }
        return history;
      }),
  };
}
