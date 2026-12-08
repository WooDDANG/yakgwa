import type {
  MaintenanceInputKind,
  MaintenanceStage,
  MaintenanceTarget,
} from "../entity/maintenance-run.js";
import {
  applyModes,
  type ApplyMode,
  type MaintenanceRunSummary,
  type StoredMaintenanceRun,
  type StoredProposalVersion,
} from "../entity/maintenance-run-view.js";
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
    applyModes: applyModesOf(run.sourceChecksJson),
  };
}

/**
 * 출처 점검 내역 원문에서 변경 구간이 쓴 반영 방식을 고정 순서로 모은다. 목록 태그용이라 모양이
 * 틀린 항목은 조용히 건너뛴다(자세한 검사는 상세 서비스가 한다).
 */
export function applyModesOf(json: unknown): ApplyMode[] {
  const sources =
    json && typeof json === "object"
      ? (json as { sources?: unknown }).sources
      : undefined;
  const found = new Set<unknown>();
  for (const source of Array.isArray(sources) ? sources : []) {
    const findings = (source as { findings?: unknown } | null)?.findings;
    for (const finding of Array.isArray(findings) ? findings : []) {
      found.add((finding as { apply_mode?: unknown } | null)?.apply_mode);
    }
  }
  return applyModes.filter((mode) => found.has(mode));
}

/** `ValidationAttempt.resultJson`(AI의 `validation_attempts` 항목)에서 대상 변경과 시도 순번을 꺼낸다. */
function attemptTarget(resultJson: unknown) {
  const raw =
    resultJson && typeof resultJson === "object"
      ? (resultJson as Record<string, unknown>)
      : {};
  return {
    delta: typeof raw.delta === "string" ? raw.delta : null,
    attempt:
      typeof raw.attempt === "number" && Number.isInteger(raw.attempt)
        ? raw.attempt
        : null,
  };
}

const detailInclude = {
  events: { orderBy: { seq: "asc" } },
  snapshots: { include: { sourceSnapshot: true, sourceDocument: true } },
  revalidatesProposal: {
    select: { version: true, maintenanceRunId: true },
  },
  proposals: {
    orderBy: { version: "asc" },
    include: {
      validations: true,
      revalidations: {
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
        select: { id: true },
      },
    },
  },
} satisfies Prisma.MaintenanceRunInclude;

/**
 * 출처 점검 내역 원문에 적힌 출처 ID. 모양은 서비스가 검사하므로 여기서는 버전 번호를 매길 출처 문서를
 * 고르는 데만 느슨하게 읽는다.
 */
function sourceIdsInChecks(json: unknown): string[] {
  const sources =
    json && typeof json === "object"
      ? (json as { sources?: unknown }).sources
      : undefined;
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((item) => {
    const id =
      item && typeof item === "object"
        ? (item as { source_id?: unknown }).source_id
        : undefined;
    return typeof id === "string" ? [id] : [];
  });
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

    async find(id): Promise<StoredMaintenanceRun | null> {
      const run = await db.maintenanceRun.findUnique({
        where: { id },
        include: detailInclude,
      });
      if (!run) return null;
      const events = run.events.map((event) => ({
        seq: event.seq,
        at: event.occurredAt,
        stage: event.stage as MaintenanceStage,
        message: event.message,
      }));
      const sourceIds = [
        ...new Set([
          ...run.snapshots.map((snapshot) => snapshot.sourceDocumentId),
          ...sourceIdsInChecks(run.sourceChecksJson),
        ]),
      ];
      const documents = sourceIds.length
        ? await db.sourceDocument.findMany({
            where: { id: { in: sourceIds } },
            orderBy: { id: "asc" },
            include: {
              snapshots: {
                orderBy: [{ capturedAt: "asc" }, { id: "asc" }],
                select: { sourceSha256: true, capturedAt: true },
              },
            },
          })
        : [];
      const proposals: StoredProposalVersion[] = run.proposals.map(
        (proposal) => ({
          version: proposal.version,
          baselineCommitSha: proposal.baselineCommitSha,
          approvable: proposal.approvable,
          proposalJson: proposal.proposalJson,
          patchText: proposal.patchText,
          reportText: proposal.reportText,
          validationAttempts: proposal.validations.map((attempt) => ({
            kind: attempt.kind,
            startedAt: attempt.startedAt,
            finishedAt: attempt.finishedAt,
            passed: attempt.passed,
            ...attemptTarget(attempt.resultJson),
          })),
          revalidatedByRunIds: proposal.revalidations.map(({ id }) => id),
        })
      );
      return {
        ...toSummary({
          ...run,
          _count: { events: events.length },
          events: run.events.slice(-1),
        }),
        events,
        reportText: proposals.length > 0 ? null : run.reportText,
        proposals,
        snapshots: run.snapshots
          .map((snapshot) => ({
            sourceId: snapshot.sourceDocumentId,
            sourceUrl: snapshot.sourceDocument.url,
            role: snapshot.role,
            sha256: snapshot.sourceSnapshot.sourceSha256,
            capturedAt: snapshot.sourceSnapshot.capturedAt,
          }))
          .sort(
            (a, b) =>
              a.sourceId.localeCompare(b.sourceId) ||
              a.role.localeCompare(b.role)
          ),
        revalidates: run.revalidatesProposal
          ? {
              runId: run.revalidatesProposal.maintenanceRunId,
              version: run.revalidatesProposal.version,
            }
          : null,
        sourceChecksJson: run.sourceChecksJson,
        sourceDocuments: documents.map((document) => ({
          id: document.id,
          authority: document.authority,
          url: document.url,
          snapshots: document.snapshots.map((snapshot) => ({
            sha256: snapshot.sourceSha256,
            capturedAt: snapshot.capturedAt,
          })),
        })),
      };
    },
  };
}
