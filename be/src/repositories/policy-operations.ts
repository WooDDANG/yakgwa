import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

const lockId = 1;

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
  | { status: "ERROR"; errorCode: string };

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
    startMaintenance: (baselineReleaseId: string) =>
      withLock(async (tx) => {
        const lock = await readLock(tx);
        if (lock.maintenanceRunId || lock.deploymentAttemptId) return null;
        const run = await tx.maintenanceRun.create({
          data: { baselineReleaseId },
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

        for (const kind of ["SANDBOX", "GROUND_TRUTH"] as const) {
          const validation = await tx.validationAttempt.findFirst({
            where: { changeProposalVersionId: proposalId, kind },
            orderBy: [{ startedAt: "desc" }, { id: "desc" }],
          });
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
          data: { appliedGeneration: attempt.startingGeneration + 1 },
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
          data: { recovery: restored ? "RESTORED" : "STALE" },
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
  };
}
