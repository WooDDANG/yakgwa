import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

export type AssessmentSnapshot = Pick<
  Prisma.AssessmentHistoryUncheckedCreateInput,
  | "sessionId"
  | "userId"
  | "origin"
  | "destination"
  | "policyReleaseId"
  | "traceId"
  | "input"
  | "result"
  | "evidence"
>;

export function createAssessmentRepository(db: PrismaClient) {
  return {
    record: (data: AssessmentSnapshot) => db.assessmentHistory.create({ data }),
    listOwned: (userId: string) =>
      db.assessmentHistory.findMany({
        where: { userId, deletedAt: null },
        orderBy: [{ assessedAt: "desc" }, { id: "desc" }],
      }),
    findOwned: (userId: string, id: string) =>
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
    listForReview: (reviewerId: string, filterUserId?: string) =>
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
    ) =>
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
