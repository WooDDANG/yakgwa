import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import type {
  DebugTrace,
  DebugTraceDetail,
  DebugTraceRecord,
} from "../entity/assessment-history.js";
import { PrismaClient } from "../generated/prisma-debug/client.js";

export function createDebugRepository(databaseUrl: string) {
  const db = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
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
          events: {
            create: events.map(
              ({ stage, occurredAt, durationMs, errorCode }) => ({
                stage,
                occurredAt,
                durationMs,
                errorCode,
              })
            ),
          },
        },
      }),
    find: (traceId: string): Promise<DebugTraceDetail | null> =>
      db.debugTrace.findUnique({
        where: { traceId },
        include: {
          events: { orderBy: [{ occurredAt: "asc" }, { id: "asc" }] },
        },
      }),
    close: () => db.$disconnect(),
  };
}
