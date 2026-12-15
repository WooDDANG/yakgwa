import { z } from "zod";
import {
  validationKinds,
  type MaintenanceInputKind,
  type MaintenanceStage,
  type MaintenanceTarget,
} from "../entity/maintenance-run.js";
import {
  parseMaintenanceReport,
  reviewStateOf,
} from "../entity/maintenance-report.js";
import {
  applyModes,
  type ApplyMode,
  type MaintenanceRunSummary,
  type StoredMaintenanceRun,
  type StoredProposalVersion,
} from "../entity/maintenance-run-view.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { MaintenanceRunViewRepository } from "../services/maintenance-run-view.js";
import {
  storedMaintenanceEvents,
  storedRunSnapshots,
} from "./policy-operations.js";

const storedValidations = z.array(
  z.object({
    kind: z.enum(validationKinds),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    passed: z.boolean().nullable(),
    resultJson: z.unknown().optional(),
    resultSha256: z.string().nullable().optional(),
  })
);

function parseEvents(eventsJson: Prisma.JsonValue) {
  const parsed = storedMaintenanceEvents.safeParse(eventsJson);
  if (!parsed.success) return [];
  return [...parsed.data]
    .sort((a, b) => a.seq - b.seq)
    .map((event) => ({
      seq: event.seq,
      at: new Date(event.occurredAt),
      stage: event.stage as MaintenanceStage,
      message: event.message,
    }));
}

function parseSnapshots(snapshotsJson: Prisma.JsonValue) {
  const parsed = storedRunSnapshots.safeParse(snapshotsJson);
  return parsed.success ? parsed.data : [];
}

function parseValidations(validationsJson: Prisma.JsonValue) {
  const parsed = storedValidations.safeParse(validationsJson);
  return parsed.success ? parsed.data : [];
}

function toSummary(
  run: Pick<
    Prisma.MaintenanceRunGetPayload<Record<string, never>>,
    | "id"
    | "status"
    | "result"
    | "inputKind"
    | "target"
    | "errorMessage"
    | "startedAt"
    | "finishedAt"
    | "sourceChecksJson"
    | "eventsJson"
    | "reportText"
  > & { proposals: { version: number; reportText: string }[] }
): MaintenanceRunSummary {
  const events = parseEvents(run.eventsJson);
  // 수정안이 있으면 가장 새 버전의 보고서가 본문이다
  const report = parseMaintenanceReport(
    run.proposals.toSorted((a, b) => b.version - a.version)[0]?.reportText ??
      run.reportText
  );
  return {
    id: run.id,
    title: report?.title ?? null,
    reviewState: reviewStateOf(report),
    status: run.status,
    result: run.result,
    inputKind: run.inputKind as MaintenanceInputKind | null,
    target: run.target as MaintenanceTarget | null,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    eventCount: events.length,
    latestStage: events.at(-1)?.stage ?? null,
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

/** `validationsJson` 항목의 `resultJson`에서 대상 변경과 시도 순번을 꺼낸다. */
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
  revalidatesProposal: {
    select: { version: true, maintenanceRunId: true },
  },
  proposals: {
    orderBy: { version: "asc" },
    include: {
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
        include: { proposals: { select: { version: true, reportText: true } } },
      });
      return runs.map(toSummary);
    },

    async find(id): Promise<StoredMaintenanceRun | null> {
      const run = await db.maintenanceRun.findUnique({
        where: { id },
        include: detailInclude,
      });
      if (!run) return null;
      const events = parseEvents(run.eventsJson);
      const rawSnapshots = parseSnapshots(run.snapshotsJson);
      const snapshotIds = [
        ...new Set(rawSnapshots.map((item) => item.sourceSnapshotId)),
      ];
      const snapshotRows = snapshotIds.length
        ? await db.sourceSnapshot.findMany({
            where: { id: { in: snapshotIds } },
            include: { sourceDocument: true },
          })
        : [];
      const snapshotsById = new Map(snapshotRows.map((row) => [row.id, row]));

      const sourceIds = [
        ...new Set([
          ...rawSnapshots.map((snapshot) => snapshot.sourceDocumentId),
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
          validationAttempts: parseValidations(proposal.validationsJson).map(
            (attempt) => ({
              kind: attempt.kind,
              startedAt: new Date(attempt.startedAt),
              finishedAt: attempt.finishedAt
                ? new Date(attempt.finishedAt)
                : null,
              passed: attempt.passed,
              ...attemptTarget(attempt.resultJson),
            })
          ),
          revalidatedByRunIds: proposal.revalidations.map(
            ({ id: runId }) => runId
          ),
        })
      );
      return {
        ...toSummary(run),
        events,
        reportText: proposals.length > 0 ? null : run.reportText,
        proposals,
        snapshots: rawSnapshots
          .flatMap((snapshot) => {
            const row = snapshotsById.get(snapshot.sourceSnapshotId);
            if (!row) return [];
            return [
              {
                sourceId: snapshot.sourceDocumentId,
                sourceUrl: row.sourceDocument.url,
                role: snapshot.role,
                sha256: row.sourceSha256,
                capturedAt: row.capturedAt,
              },
            ];
          })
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
