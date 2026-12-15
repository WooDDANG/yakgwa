import { z } from "zod";
import {
  isFinished,
  maintenanceStages,
  type HarnessRun,
  type MaintenanceInputKind,
  type MaintenanceRunState,
  type MaintenanceStatus,
  type MaintenanceTarget,
  type ProposalOutput,
  type SnapshotRef,
  type StoreProposalOutcome,
} from "../entity/maintenance-run.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";

/** 선택 JSON 열에 넣을 값. 없으면 SQL NULL로 둔다. */
function jsonOrNull(value: unknown) {
  return value === null || value === undefined
    ? Prisma.DbNull
    : (value as Prisma.InputJsonValue);
}

const storedEvent = z.object({
  seq: z.number().int().nonnegative(),
  occurredAt: z.string(),
  stage: z.enum(maintenanceStages),
  message: z.string(),
});
export const storedMaintenanceEvents = z.array(storedEvent);

const storedSnapshot = z.object({
  sourceDocumentId: z.string(),
  sourceSnapshotId: z.string(),
  role: z.enum(["PREVIOUS", "CURRENT"]),
});
export const storedRunSnapshots = z.array(storedSnapshot);

interface MaintenanceCompletion {
  status: "ERROR";
  errorCode: string;
  errorMessage?: string;
}

interface MaintenanceStart {
  /** BE가 정한 실행 ID. AI의 `run_id`로도 쓴다. 없으면 만든다. */
  id?: string;
  inputKind?: MaintenanceInputKind;
  target?: MaintenanceTarget;
}

const maintenanceInclude = {
  _count: { select: { proposals: true } },
} as const;

function parseEvents(eventsJson: Prisma.JsonValue) {
  const parsed = storedMaintenanceEvents.safeParse(eventsJson);
  return parsed.success ? parsed.data : [];
}

function toMaintenanceState(
  run: Prisma.MaintenanceRunGetPayload<{ include: typeof maintenanceInclude }>
): MaintenanceRunState {
  return {
    id: run.id,
    status: run.status,
    result: run.result,
    approvable: run.approvable,
    inputKind: run.inputKind as MaintenanceInputKind | null,
    target: run.target as MaintenanceTarget | null,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    eventCount: parseEvents(run.eventsJson).length,
    outputsStored: run._count.proposals > 0 || run.reportText !== null,
  };
}

export function createPolicyOperationsRepository(db: PrismaClient) {
  function withRunLock<T>(
    runId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>
  ) {
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM maintenance_run WHERE id = ${runId} FOR UPDATE`;
      return work(tx);
    });
  }

  return {
    /** 진행 중인 다른 실행이 있어도 막지 않는다. 동시에 받는 수는 AI의 `AI_MAX_CONCURRENT_RUNS`가 정한다. */
    startMaintenance: (
      baselineReleaseId: string,
      { id, inputKind, target }: MaintenanceStart = {}
    ) =>
      db.maintenanceRun.create({
        data: {
          id,
          baselineReleaseId,
          inputKind,
          target,
          eventsJson: [],
          snapshotsJson: [],
        },
      }),

    finishMaintenance: (id: string, completion: MaintenanceCompletion) =>
      withRunLock(id, async (tx) => {
        const stored = await tx.maintenanceRun.findUnique({
          where: { id },
          select: { status: true },
        });
        if (!stored || isFinished(stored.status)) return false;
        await tx.maintenanceRun.update({
          where: { id },
          data: { ...completion, finishedAt: new Date() },
        });
        return true;
      }),

    findMaintenance: async (
      id: string
    ): Promise<MaintenanceRunState | null> => {
      const run = await db.maintenanceRun.findUnique({
        where: { id },
        include: maintenanceInclude,
      });
      return run && toMaintenanceState(run);
    },

    /**
     * AI가 알려 준 실행 전체를 저장한다(#387). 알림이 와도, 알림 없이 조회해도 같은 코드를 쓴다.
     * 이벤트는 순번(`seq`) 기준으로 중복 없이 병합하고, 끝난 실행은 더 바꾸지 않으므로 멱등하다.
     */
    recordMaintenance: (id: string, run: HarnessRun) =>
      withRunLock(id, async (tx) => {
        const stored = await tx.maintenanceRun.findUnique({ where: { id } });
        if (!stored) return null;
        if (!isFinished(stored.status)) {
          const status: MaintenanceStatus = run.status;
          const finished = isFinished(status);
          const existingEvents = new Map(
            parseEvents(stored.eventsJson).map((event) => [event.seq, event])
          );
          for (const [seq, event] of run.events.entries()) {
            if (!existingEvents.has(seq)) {
              existingEvents.set(seq, {
                seq,
                occurredAt: event.at.toISOString(),
                stage: event.stage,
                message: event.message,
              });
            }
          }
          const mergedEvents = [...existingEvents.values()].sort(
            (a, b) => a.seq - b.seq
          );
          await tx.maintenanceRun.update({
            where: { id },
            data: {
              status,
              result: run.result,
              approvable: run.approvable,
              inputKind: run.inputKind,
              target: run.target,
              errorCode: status === "ERROR" ? "HARNESS_RUN_ERROR" : null,
              errorMessage: run.errorMessage,
              finishedAt: finished ? (run.finishedAt ?? new Date()) : null,
              eventsJson: mergedEvents as Prisma.InputJsonValue,
            },
          });
        }
        const saved = await tx.maintenanceRun.findUniqueOrThrow({
          where: { id },
          include: maintenanceInclude,
        });
        return toMaintenanceState(saved);
      }),

    checkSnapshots: async (refs: SnapshotRef[]) => {
      const sourceIds = [...new Set(refs.map(({ sourceId }) => sourceId))];
      const known = new Set(
        (
          await db.sourceDocument.findMany({
            where: { id: { in: sourceIds } },
            select: { id: true },
          })
        ).map(({ id }) => id)
      );
      const missing: SnapshotRef[] = [];
      const seen = new Set<string>();
      for (const ref of refs) {
        const key = `${ref.sourceId}:${ref.sha256}`;
        if (!known.has(ref.sourceId) || seen.has(key)) continue;
        seen.add(key);
        const found = await db.sourceSnapshot.findFirst({
          where: { sourceDocumentId: ref.sourceId, sourceSha256: ref.sha256 },
          select: { id: true },
        });
        if (!found) missing.push(ref);
      }
      return {
        unknownSources: sourceIds.filter((id) => !known.has(id)),
        missing,
      };
    },

    /**
     * 끝난 실행의 수정안을 한 트랜잭션으로 저장한다(#388). 수정안 버전은 실행마다 1번부터 붙고, 이 실행의
     * 수정안이 이미 있으면 아무것도 바꾸지 않아 멱등하다.
     * `fetched`에 없는 스냅샷이 BE에도 없으면 원문을 확인하지 못한 것이므로 저장하지 않고 실패한다.
     */
    storeProposal: (
      output: ProposalOutput,
      fetched: SnapshotRef[]
    ): Promise<StoreProposalOutcome> =>
      withRunLock(output.runId, async (tx) => {
        // 같은 출처를 동시에 점검하는 다른 실행과 같은 판을 두 번 만들지 않도록, 출처 문서 행을 ID 순서로 잠근다.
        // 일반 조회보다 먼저 잠가야 한다: 조회가 먼저 나가면 DB가 그 시점의 화면을 고정해, 다른 실행이 방금 저장한 판이 보이지 않는다.
        const sourceIds = [
          ...new Set(output.snapshots.map(({ sourceId }) => sourceId)),
        ].sort();
        if (sourceIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM source_document WHERE id IN (${Prisma.join(sourceIds)}) ORDER BY id FOR UPDATE`;
        }
        const run = await tx.maintenanceRun.findUnique({
          where: { id: output.runId },
          include: { baselineRelease: true },
        });
        if (!run) return "run_not_found";
        if (
          await tx.changeProposalVersion.findFirst({
            where: { maintenanceRunId: run.id },
          })
        ) {
          return "exists";
        }
        const baselineCommitSha = run.baselineRelease.policyCommitSha;
        if (output.baseCommit && output.baseCommit !== baselineCommitSha)
          return "base_commit_mismatch";

        const received = new Set(
          fetched.map(({ sourceId, sha256 }) => `${sourceId}:${sha256}`)
        );
        async function storedSnapshot(
          sourceDocumentId: string,
          sourceSha256: string,
          capturedAt: Date
        ) {
          const select = { id: true, capturedAt: true } as const;
          return (
            (await tx.sourceSnapshot.findFirst({
              where: { sourceDocumentId, sourceSha256 },
              select,
            })) ??
            (await tx.sourceSnapshot.create({
              data: {
                sourceDocumentId,
                sourceSha256,
                sourceLocation: `sha256:${sourceSha256}`,
                capturedAt,
              },
              select,
            }))
          );
        }

        // 원문을 확인하지 못한 스냅샷이 하나라도 있으면 아무것도 만들지 않는다.
        for (const { sourceId, previousHash, newHash } of output.snapshots) {
          for (const hash of [newHash, previousHash]) {
            if (
              hash &&
              !received.has(`${sourceId}:${hash}`) &&
              !(await tx.sourceSnapshot.findFirst({
                where: { sourceDocumentId: sourceId, sourceSha256: hash },
              }))
            )
              return "snapshot_unverified";
          }
        }

        const snapshotsJson: {
          sourceDocumentId: string;
          sourceSnapshotId: string;
          role: "PREVIOUS" | "CURRENT";
        }[] = [];
        for (const snapshot of output.snapshots) {
          const current = await storedSnapshot(
            snapshot.sourceId,
            snapshot.newHash,
            snapshot.fetchedAt
          );
          snapshotsJson.push({
            sourceDocumentId: snapshot.sourceId,
            sourceSnapshotId: current.id,
            role: "CURRENT",
          });
          if (snapshot.previousHash) {
            // AI는 이전 판을 확보한 시각을 주지 않는다. 화면의 버전 번호는 확보한 순서라서(v1 → v2),
            // 처음 보는 이전 판은 새 판 바로 앞에 둔다.
            const previous = await storedSnapshot(
              snapshot.sourceId,
              snapshot.previousHash,
              new Date(current.capturedAt.getTime() - 1)
            );
            snapshotsJson.push({
              sourceDocumentId: snapshot.sourceId,
              sourceSnapshotId: previous.id,
              role: "PREVIOUS",
            });
          }
        }
        await tx.changeProposalVersion.create({
          data: {
            maintenanceRunId: run.id,
            version: 1,
            baselineCommitSha,
            proposalJson: output.proposalJson as Prisma.InputJsonValue,
            patchText: output.patchText,
            patchSha256: output.patchSha256,
            reportText: output.reportText,
            reportSha256: output.reportSha256,
            approvable: output.approvable,
            validationsJson: output.validationAttempts.map((attempt) => ({
              kind: attempt.kind,
              startedAt: attempt.startedAt.toISOString(),
              finishedAt: attempt.finishedAt.toISOString(),
              passed: attempt.ok,
              resultJson: attempt.raw,
              resultSha256: attempt.logSha256,
            })) as Prisma.InputJsonValue,
          },
        });
        // 실행의 승인 가능 표시는 수정안 버전의 값과 맞춘다(수정안 쪽이 원천이다).
        await tx.maintenanceRun.update({
          where: { id: run.id },
          data: {
            approvable: output.approvable,
            sourceChecksJson: jsonOrNull(output.sourceChecksJson),
            snapshotsJson: snapshotsJson as Prisma.InputJsonValue,
          },
        });
        return "stored";
      }),

    storeReport: (id: string, reportText: string, sourceChecksJson: unknown) =>
      withRunLock(id, async (tx) => {
        const { count } = await tx.maintenanceRun.updateMany({
          where: { id, reportText: null },
          data: { reportText, sourceChecksJson: jsonOrNull(sourceChecksJson) },
        });
        return (
          count > 0 || (await tx.maintenanceRun.count({ where: { id } })) > 0
        );
      }),

    failMaintenanceOutput: (
      id: string,
      { errorCode, errorMessage }: { errorCode: string; errorMessage: string }
    ) =>
      withRunLock(id, async (tx) => {
        const { count } = await tx.maintenanceRun.updateMany({
          where: {
            id,
            status: "DONE",
            reportText: null,
            proposals: { none: {} },
          },
          data: {
            status: "ERROR",
            result: null,
            approvable: false,
            errorCode,
            errorMessage,
          },
        });
        return count > 0;
      }),
  };
}
