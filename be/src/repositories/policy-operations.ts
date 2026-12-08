import {
  isFinished,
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

const lockId = 1;

/** 선택 JSON 열에 넣을 값. 없으면 SQL NULL로 둔다. */
function jsonOrNull(value: unknown) {
  return value === null || value === undefined
    ? Prisma.DbNull
    : (value as Prisma.InputJsonValue);
}

type Review = {
  reviewerId: string;
  proposalId: string;
  reason: string;
};

type MaintenanceCompletion =
  | {
      status: "DONE";
      result: "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED";
    }
  | { status: "ERROR"; errorCode: string; errorMessage?: string };

interface MaintenanceStart {
  /** BE가 정한 실행 ID. AI의 `run_id`로도 쓴다. 없으면 만든다. */
  id?: string;
  inputKind?: MaintenanceInputKind;
  target?: MaintenanceTarget;
  startedById?: string;
}

const maintenanceInclude = {
  _count: { select: { events: true, proposals: true } },
} as const;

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
    startedById: run.startedById,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    eventCount: run._count.events,
    outputsStored: run._count.proposals > 0 || run.reportText !== null,
  };
}

export function createPolicyOperationsRepository(db: PrismaClient) {
  function withLock<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM policy_operation_lock WHERE id = ${lockId} FOR UPDATE`;
      return work(tx);
    });
  }

  const readLock = (tx: Prisma.TransactionClient) =>
    tx.policyOperationLock.findUniqueOrThrow({ where: { id: lockId } });

  const canReview = (tx: Prisma.TransactionClient, userId: string) =>
    tx.accessGrant.findUnique({ where: { userId, revokedAt: null } });

  async function activeDeployment(tx: Prisma.TransactionClient, id: string) {
    const lock = await readLock(tx);
    if (lock.deploymentAttemptId !== id) return null;
    return tx.deploymentAttempt.findUnique({
      where: { id, status: "RUNNING" },
      include: { reviewDecision: true },
    });
  }

  async function startDeployment(
    tx: Prisma.TransactionClient,
    reviewDecisionId: string,
    environmentId: string,
    attemptNumber: number,
    baselineCommitSha: string
  ) {
    const environment = await tx.serviceEnvironment.findUniqueOrThrow({
      where: { id: environmentId },
      include: { activeRelease: true },
    });
    if (environment.activeRelease?.policyCommitSha !== baselineCommitSha)
      return null;
    const attempt = await tx.deploymentAttempt.create({
      data: {
        reviewDecisionId,
        environmentId,
        attemptNumber,
        previousReleaseId: environment.activeReleaseId,
        startingGeneration: environment.activationGeneration,
      },
    });
    await tx.policyOperationLock.update({
      where: { id: lockId },
      data: { deploymentAttemptId: attempt.id },
    });
    return attempt;
  }

  return {
    startMaintenance: (
      baselineReleaseId: string,
      { id, inputKind, target, startedById }: MaintenanceStart = {}
    ) =>
      withLock(async (tx) => {
        const lock = await readLock(tx);
        if (lock.maintenanceRunId || lock.deploymentAttemptId) return null;
        const run = await tx.maintenanceRun.create({
          data: { id, baselineReleaseId, inputKind, target, startedById },
        });
        await tx.policyOperationLock.update({
          where: { id: lockId },
          data: { maintenanceRunId: run.id },
        });
        return run;
      }),

    finishMaintenance: (id: string, completion: MaintenanceCompletion) =>
      withLock(async (tx) => {
        const lock = await readLock(tx);
        if (lock.maintenanceRunId !== id) return false;
        await tx.maintenanceRun.update({
          where: { id },
          data: { ...completion, finishedAt: new Date() },
        });
        await tx.policyOperationLock.update({
          where: { id: lockId },
          data: { maintenanceRunId: null },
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
     * 이벤트는 (실행 ID, 순번)으로 한 번만 남기고, 끝난 실행은 더 바꾸지 않으므로 같은 값을 몇 번 저장해도
     * 한 번 저장한 것과 같다. 끝났다고 알려 주면 결과와 종료 시각을 남기고 잠금을 푼다.
     */
    recordMaintenance: (id: string, run: HarnessRun) =>
      withLock(async (tx) => {
        const stored = await tx.maintenanceRun.findUnique({ where: { id } });
        if (!stored) return null;
        if (!isFinished(stored.status)) {
          const status: MaintenanceStatus = run.status;
          const finished = isFinished(status);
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
            },
          });
          if (finished) {
            await tx.policyOperationLock.updateMany({
              where: { id: lockId, maintenanceRunId: id },
              data: { maintenanceRunId: null },
            });
          }
          await tx.maintenanceRunEvent.createMany({
            data: run.events.map((event, seq) => ({
              maintenanceRunId: id,
              seq,
              occurredAt: event.at,
              stage: event.stage,
              message: event.message,
            })),
            skipDuplicates: true,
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
     * 수정안이 이미 있으면 아무것도 바꾸지 않아 같은 수정안을 몇 번 받아도 한 번 받은 것과 같다.
     * `fetched`에 없는 스냅샷이 BE에도 없으면 원문을 확인하지 못한 것이므로 저장하지 않고 실패한다.
     */
    storeProposal: (
      output: ProposalOutput,
      fetched: SnapshotRef[]
    ): Promise<StoreProposalOutcome> =>
      withLock(async (tx) => {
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
        async function snapshotId(
          sourceDocumentId: string,
          sourceSha256: string,
          capturedAt: Date
        ) {
          const found = await tx.sourceSnapshot.findFirst({
            where: { sourceDocumentId, sourceSha256 },
            select: { id: true },
          });
          if (found) return found.id;
          const created = await tx.sourceSnapshot.create({
            data: {
              sourceDocumentId,
              sourceSha256,
              sourceLocation: `sha256:${sourceSha256}`,
              capturedAt,
            },
          });
          return created.id;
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

        const runSnapshots: Prisma.RunSnapshotCreateManyInput[] = [];
        for (const snapshot of output.snapshots) {
          const base = {
            maintenanceRunId: run.id,
            sourceDocumentId: snapshot.sourceId,
          };
          runSnapshots.push({
            ...base,
            role: "CURRENT",
            sourceSnapshotId: await snapshotId(
              snapshot.sourceId,
              snapshot.newHash,
              snapshot.fetchedAt
            ),
          });
          if (snapshot.previousHash) {
            runSnapshots.push({
              ...base,
              role: "PREVIOUS",
              sourceSnapshotId: await snapshotId(
                snapshot.sourceId,
                snapshot.previousHash,
                snapshot.fetchedAt
              ),
            });
          }
        }
        await tx.runSnapshot.createMany({ data: runSnapshots });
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
            validations: {
              create: output.validationAttempts.map((attempt) => ({
                kind: attempt.kind,
                startedAt: attempt.startedAt,
                finishedAt: attempt.finishedAt,
                passed: attempt.ok,
                resultJson: attempt.raw as Prisma.InputJsonValue,
                resultSha256: attempt.logSha256,
              })),
            },
          },
        });
        // 실행의 승인 가능 표시는 수정안 버전의 값과 맞춘다(수정안 쪽이 원천이다).
        await tx.maintenanceRun.update({
          where: { id: run.id },
          data: {
            approvable: output.approvable,
            sourceChecksJson: jsonOrNull(output.sourceChecksJson),
          },
        });
        return "stored";
      }),

    storeReport: (id: string, reportText: string, sourceChecksJson: unknown) =>
      withLock(async (tx) => {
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
      withLock(async (tx) => {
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

    reject: ({ reviewerId, proposalId, reason }: Review) =>
      withLock(async (tx) => {
        if (!(await canReview(tx, reviewerId))) return null;
        const existing = await tx.reviewDecision.findUnique({
          where: { changeProposalVersionId: proposalId },
        });
        if (existing) return existing.outcome === "REJECTED" ? existing : null;
        const proposal = await tx.changeProposalVersion.findUnique({
          where: { id: proposalId },
        });
        if (!proposal) return null;
        return tx.reviewDecision.create({
          data: {
            reviewerId,
            changeProposalVersionId: proposalId,
            reason,
            outcome: "REJECTED",
            baselineCommitSha: proposal.baselineCommitSha,
            patchSha256: proposal.patchSha256,
          },
        });
      }),

    approve: ({
      reviewerId,
      proposalId,
      reason,
      environmentId,
    }: Review & { environmentId: string }) =>
      withLock(async (tx) => {
        if (!(await canReview(tx, reviewerId))) return null;
        const existing = await tx.reviewDecision.findUnique({
          where: { changeProposalVersionId: proposalId },
          include: { deployments: { where: { attemptNumber: 1 } } },
        });
        if (existing) {
          const first = existing.deployments[0];
          return first?.environmentId === environmentId ? first : null;
        }

        const lock = await readLock(tx);
        if (lock.maintenanceRunId || lock.deploymentAttemptId) return null;
        const proposal = await tx.changeProposalVersion.findUnique({
          where: { id: proposalId },
          include: { maintenanceRun: true },
        });
        if (
          !proposal?.approvable ||
          proposal.maintenanceRun.status !== "DONE" ||
          proposal.maintenanceRun.result !== "VALIDATED"
        )
          return null;

        // 전체 검증은 반드시 통과해야 한다. 독립 정답 평가는 기대 판정이 있는 수정안에만 있으므로,
        // 시도가 있을 때만 마지막 시도의 통과를 요구한다(ADR-0007).
        for (const kind of ["SANDBOX", "GROUND_TRUTH"] as const) {
          const validation = await tx.validationAttempt.findFirst({
            where: { changeProposalVersionId: proposalId, kind },
            orderBy: [{ startedAt: "desc" }, { id: "desc" }],
          });
          if (!validation && kind === "GROUND_TRUTH") continue;
          if (!validation?.passed || !validation.finishedAt) return null;
        }
        const environment = await tx.serviceEnvironment.findUnique({
          where: { id: environmentId },
          include: { activeRelease: true },
        });
        if (
          environment?.activeRelease?.policyCommitSha !==
          proposal.baselineCommitSha
        )
          return null;

        const decision = await tx.reviewDecision.create({
          data: {
            reviewerId,
            changeProposalVersionId: proposalId,
            reason,
            outcome: "APPROVED",
            baselineCommitSha: proposal.baselineCommitSha,
            patchSha256: proposal.patchSha256,
          },
        });
        return startDeployment(
          tx,
          decision.id,
          environmentId,
          1,
          decision.baselineCommitSha
        );
      }),

    retry: (reviewDecisionId: string, reviewerId: string) =>
      withLock(async (tx) => {
        if (!(await canReview(tx, reviewerId))) return null;
        const lock = await readLock(tx);
        if (lock.maintenanceRunId || lock.deploymentAttemptId) return null;
        const previous = await tx.deploymentAttempt.findFirst({
          where: { reviewDecisionId, reviewDecision: { outcome: "APPROVED" } },
          orderBy: { attemptNumber: "desc" },
          include: {
            reviewDecision: { include: { changeProposalVersion: true } },
          },
        });
        if (previous?.status !== "FAILED") return null;
        const decision = previous.reviewDecision;
        if (
          decision.patchSha256 !== decision.changeProposalVersion.patchSha256 ||
          decision.baselineCommitSha !==
            decision.changeProposalVersion.baselineCommitSha
        )
          return null;
        return startDeployment(
          tx,
          reviewDecisionId,
          previous.environmentId,
          previous.attemptNumber + 1,
          decision.baselineCommitSha
        );
      }),

    recordPullRequest: (
      id: string,
      pullRequestNumber: number,
      pullRequestHeadSha: string
    ) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt ||
          attempt.merged ||
          !pullRequestHeadSha ||
          pullRequestNumber <= 0
        )
          return false;
        if (
          attempt.pullRequestNumber === pullRequestNumber &&
          attempt.pullRequestHeadSha === pullRequestHeadSha
        )
          return true;
        await tx.deploymentAttempt.update({
          where: { id },
          data: { pullRequestNumber, pullRequestHeadSha, ciPassed: null },
        });
        return true;
      }),

    recordCi: (id: string, headSha: string, ciPassed: boolean) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt?.pullRequestNumber ||
          attempt.merged ||
          attempt.pullRequestHeadSha !== headSha
        )
          return false;
        await tx.deploymentAttempt.update({
          where: { id },
          data: { ciPassed },
        });
        return true;
      }),

    recordMerge: (id: string, headSha: string, mergeCommitSha: string | null) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt?.ciPassed ||
          attempt.pullRequestHeadSha !== headSha ||
          attempt.merged
        )
          return false;
        await tx.deploymentAttempt.update({
          where: { id },
          data: { merged: mergeCommitSha !== null, mergeCommitSha },
        });
        return true;
      }),

    linkRelease: (id: string, targetReleaseId: string) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt ||
          attempt.appliedGeneration !== null ||
          !attempt.ciPassed ||
          !attempt.merged
        )
          return false;
        if (
          attempt.targetReleaseId &&
          attempt.targetReleaseId !== targetReleaseId
        )
          return false;
        const release = await tx.policyRelease.findUnique({
          where: { id: targetReleaseId },
          select: {
            originChangeProposalVersionId: true,
            policyCommitSha: true,
            originChangeProposalVersion: {
              select: { baselineCommitSha: true, patchSha256: true },
            },
          },
        });
        if (
          release?.originChangeProposalVersionId !==
            attempt.reviewDecision.changeProposalVersionId ||
          release.policyCommitSha !== attempt.mergeCommitSha ||
          release.originChangeProposalVersion?.baselineCommitSha !==
            attempt.reviewDecision.baselineCommitSha ||
          release.originChangeProposalVersion.patchSha256 !==
            attempt.reviewDecision.patchSha256
        )
          return false;
        await tx.deploymentAttempt.update({
          where: { id },
          data: { targetReleaseId },
        });
        return true;
      }),

    // 실행본의 예상 릴리스 응답을 확인한 반영 작업에서 호출한다.
    activate: (id: string) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt?.targetReleaseId ||
          attempt.appliedGeneration !== null ||
          attempt.recovery
        )
          return false;
        const { count } = await tx.serviceEnvironment.updateMany({
          where: {
            id: attempt.environmentId,
            activeReleaseId: attempt.previousReleaseId,
            activationGeneration: attempt.startingGeneration,
          },
          data: {
            activeReleaseId: attempt.targetReleaseId,
            activationGeneration: { increment: 1 },
          },
        });
        if (count !== 1) return false;
        await tx.deploymentAttempt.update({
          where: { id },
          data: {
            appliedGeneration: attempt.startingGeneration + 1,
            activatedAt: new Date(),
          },
        });
        return true;
      }),

    // 실행본 복구를 확인한 반영 작업에서 호출해 DB 상태를 일치시킨다.
    restore: (id: string) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (!attempt || attempt.recovery || !attempt.previousReleaseId)
          return false;
        const where = {
          id: attempt.environmentId,
          activeReleaseId:
            attempt.appliedGeneration === null
              ? attempt.previousReleaseId
              : attempt.targetReleaseId,
          activationGeneration:
            attempt.appliedGeneration ?? attempt.startingGeneration,
        };
        const restored =
          attempt.appliedGeneration === null
            ? Boolean(await tx.serviceEnvironment.findUnique({ where }))
            : (
                await tx.serviceEnvironment.updateMany({
                  where,
                  data: {
                    activeReleaseId: attempt.previousReleaseId,
                    activationGeneration: { increment: 1 },
                  },
                })
              ).count === 1;
        await tx.deploymentAttempt.update({
          where: { id },
          data: restored
            ? {
                recovery: "RESTORED",
                restoredAt:
                  attempt.appliedGeneration === null ? undefined : new Date(),
              }
            : { recovery: "STALE" },
        });
        return restored;
      }),

    finishDeployment: (
      id: string,
      status: "COMPLETED" | "FAILED",
      failureReason?: string,
      recoveryFailed = false
    ) =>
      withLock(async (tx) => {
        const attempt = await activeDeployment(tx, id);
        if (
          !attempt ||
          (status === "COMPLETED" &&
            (attempt.appliedGeneration === null ||
              attempt.recovery ||
              recoveryFailed))
        )
          return false;
        await tx.deploymentAttempt.update({
          where: { id },
          data: {
            status,
            failureReason,
            recovery: recoveryFailed ? "FAILED" : undefined,
            finishedAt: new Date(),
          },
        });
        await tx.policyOperationLock.update({
          where: { id: lockId },
          data: { deploymentAttemptId: null },
        });
        return true;
      }),

    /**
     * 반영 작업 시도 하나의 감사 기록. 원문 스냅샷(유지보수 실행이 비교한 것), 수정안(diff 위치·해시),
     * 검증 결과, 승인자와 승인 시각, 기준 커밋과 새 커밋(머지 커밋·대상 정책 버전), 이전 정책 버전,
     * 활성화·복구 시각을 한 번에 읽는다.
     */
    readDeploymentAudit: (id: string) =>
      db.deploymentAttempt.findUnique({
        where: { id },
        include: {
          previousRelease: { select: { id: true, policyCommitSha: true } },
          targetRelease: {
            select: { id: true, policyCommitSha: true, creationPath: true },
          },
          reviewDecision: {
            include: {
              reviewer: { select: { id: true } },
              changeProposalVersion: {
                include: {
                  validations: {
                    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
                  },
                  maintenanceRun: {
                    include: {
                      snapshots: {
                        include: {
                          sourceSnapshot: { include: { sourceDocument: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
  };
}
