import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient, type Prisma } from "../generated/prisma-debug/client.js";

type DebugEvent = Pick<
  Prisma.DebugEventCreateWithoutTraceInput,
  "stage" | "occurredAt" | "durationMs" | "errorCode"
>;

export type DebugTrace = Pick<
  Prisma.DebugTraceCreateInput,
  "startedAt" | "durationMs" | "outcome"
> & {
  events: DebugEvent[];
};

export function createDebugRepository(databaseUrl: string) {
  const db = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
  return {
    record: (
      traceId: string,
      policyReleaseId: string,
      { startedAt, durationMs, outcome, events }: DebugTrace
    ) =>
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
    find: (traceId: string) =>
      db.debugTrace.findUnique({
        where: { traceId },
        include: {
          events: { orderBy: [{ occurredAt: "asc" }, { id: "asc" }] },
        },
      }),
    close: () => db.$disconnect(),
  };
}
