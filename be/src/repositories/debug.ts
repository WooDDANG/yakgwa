import { z } from "zod";
import type {
  DebugTrace,
  DebugTraceDetail,
  DebugTraceRecord,
} from "../entity/assessment-history.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

const storedDebugEvent = z.object({
  stage: z.string(),
  occurredAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative(),
  errorCode: z.string().nullable().optional(),
});
const storedDebugEvents = z.array(storedDebugEvent);

export function createDebugRepository(db: PrismaClient) {
  return {
    record: (
      traceId: string,
      policyReleaseId: string,
      { startedAt, durationMs, outcome, events }: DebugTrace
    ): Promise<DebugTraceRecord> =>
      db.debugTrace.create({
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
        select: {
          traceId: true,
          policyReleaseId: true,
          startedAt: true,
          durationMs: true,
          outcome: true,
        },
      }),
    async find(traceId: string): Promise<DebugTraceDetail | null> {
      const row = await db.debugTrace.findUnique({ where: { traceId } });
      if (!row) return null;
      const parsed = storedDebugEvents.parse(row.eventsJson);
      return {
        traceId: row.traceId,
        policyReleaseId: row.policyReleaseId,
        startedAt: row.startedAt,
        durationMs: row.durationMs,
        outcome: row.outcome,
        events: parsed.map((event) => ({
          stage: event.stage,
          occurredAt: new Date(event.occurredAt),
          durationMs: event.durationMs,
          errorCode: event.errorCode ?? null,
        })),
      };
    },
  };
}
