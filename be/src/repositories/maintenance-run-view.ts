import type {
  MaintenanceInputKind,
  MaintenanceStage,
  MaintenanceTarget,
} from "../entity/maintenance-run.js";
import type { MaintenanceRunSummary } from "../entity/maintenance-run-view.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { MaintenanceRunViewRepository } from "../services/maintenance-run-view.js";

const listInclude = {
  _count: { select: { events: true } },
  events: { orderBy: { seq: "desc" }, take: 1, select: { stage: true } },
} satisfies Prisma.MaintenanceRunInclude;

function toSummary(
  run: Prisma.MaintenanceRunGetPayload<{ include: typeof listInclude }>
): MaintenanceRunSummary {
  return {
    id: run.id,
    status: run.status,
    result: run.result,
    inputKind: run.inputKind as MaintenanceInputKind | null,
    target: run.target as MaintenanceTarget | null,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    eventCount: run._count.events,
    latestStage: (run.events[0]?.stage as MaintenanceStage | undefined) ?? null,
  };
}

/** 시연 화면용 유지보수 실행 조회. 읽기만 한다(#400). */
export function createMaintenanceRunViewRepository(
  db: PrismaClient
): MaintenanceRunViewRepository {
  return {
    async listRecent(limit) {
      const runs = await db.maintenanceRun.findMany({
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: limit,
        include: listInclude,
      });
      return runs.map(toSummary);
    },

    async find(id) {
      const run = await db.maintenanceRun.findUnique({
        where: { id },
        include: { events: { orderBy: { seq: "asc" } } },
      });
      if (!run) return null;
      const events = run.events.map((event) => ({
        seq: event.seq,
        at: event.occurredAt,
        stage: event.stage as MaintenanceStage,
        message: event.message,
      }));
      return {
        ...toSummary({
          ...run,
          _count: { events: events.length },
          events: run.events.slice(-1),
        }),
        events,
      };
    },
  };
}
