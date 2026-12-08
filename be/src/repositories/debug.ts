import type { DebugTrace } from "../entity/assessment-history.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

export function createDebugRepository(db: PrismaClient) {
  return {
    async record(
      traceId: string,
      policyReleaseId: string,
      { startedAt, durationMs, outcome, events }: DebugTrace
    ): Promise<void> {
      await db.debugTrace.create({
        data: {
          traceId,
          policyReleaseId,
          startedAt,
          durationMs,
          outcome,
          eventsJson: events.map(
            ({ stage, occurredAt, durationMs: eventMs, errorCode }) => ({
              stage,
              occurredAt: occurredAt.toISOString(),
              durationMs: eventMs,
              errorCode: errorCode ?? null,
            })
          ) as Prisma.InputJsonValue,
        },
      });
    },
  };
}
