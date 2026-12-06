import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { expect, test } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { createAssessmentRepository } from "../src/repositories/assessment.js";

import { createPolicyOperationsRepository } from "../src/repositories/policy-operations.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "삭제한 판정은 소유자 목록에서 숨기고 운영진 열람은 감사 기록에 남긴다",
  async () => {
    const db = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl!) });
    try {
      const repo = createAssessmentRepository(db);
      const owner = await db.userAccount.create({
        data: {
          identities: {
            create: { provider: "KAKAO", providerSubject: crypto.randomUUID() },
          },
        },
      });
      const reviewer = await db.userAccount.create({
        data: { accessGrant: { create: {} } },
      });
      const release = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
        },
      });
      const saved = await repo.record({
        sessionId: crypto.randomUUID(),
        userId: owner.id,
        origin: "KR",
        destination: "JP",
        policyReleaseId: release.id,
        traceId: crypto.randomUUID(),
        input: { quantity: 1 },
        result: { status: "UNKNOWN" },
        evidence: [{ locator: "제1조" }],
      });
      expect(await repo.findOwned(owner.id, saved.id)).toMatchObject({
        result: { status: "UNKNOWN" },
      });
      expect(await repo.findOwned(reviewer.id, saved.id)).toBeNull();
      expect(await repo.softDelete(owner.id, saved.id)).toBe(true);
      expect(await repo.listOwned(owner.id)).toEqual([]);
      expect(await repo.findForReview(owner.id, { id: saved.id })).toBeNull();
      expect(
        await repo.findForReview(reviewer.id, { traceId: saved.traceId })
      ).toMatchObject({
        traceId: saved.traceId,
      });
      expect(
        await db.historyAccessAudit.findFirstOrThrow({
          where: { reviewerId: reviewer.id },
        })
      ).toMatchObject({ assessmentHistoryId: saved.id, action: "DETAIL" });
    } finally {
      await db.$disconnect();
    }
  }
);

test.skipIf(!databaseUrl)(
  "원문 비교, 수정안 승인 및 배포를 추적하고 오래된 복구를 거절한다",
  async () => {
    const db = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl!) });
    try {
      const operations = createPolicyOperationsRepository(db);
      const reviewer = await db.userAccount.create({
        data: { accessGrant: { create: {} } },
      });
      const seed = {
        policyCommitSha: crypto.randomUUID(),
        reviewedOn: new Date(),
        creationPath: "INITIAL_SEED" as const,
      };
      const baseline = await db.policyRelease.create({ data: seed });
      const env = await db.serviceEnvironment.create({
        data: { id: crypto.randomUUID(), activeReleaseId: baseline.id },
      });
      const started = await operations.startMaintenance(baseline.id);
      expect(started).not.toBeNull();
      const run = started!;
      expect(await operations.startMaintenance(baseline.id)).toBeNull();
      const firstDocument = await db.sourceDocument.create({
        data: {
          id: crypto.randomUUID(),
          authority: "기관",
          url: "https://example.test/rule",
        },
      });
      const secondDocument = await db.sourceDocument.create({
        data: {
          id: crypto.randomUUID(),
          authority: "기관",
          url: "https://example.test/other",
        },
      });
      const snapshot = {
        capturedAt: new Date(),
        sourceLocation: "test/file.pdf",
        sourceSha256: "a".repeat(64),
      };
      const previous = await db.sourceSnapshot.create({
        data: { ...snapshot, sourceDocumentId: firstDocument.id },
      });
      const current = await db.sourceSnapshot.create({
        data: { ...snapshot, sourceDocumentId: firstDocument.id },
      });
      const compare = {
        maintenanceRunId: run.id,
        sourceDocumentId: firstDocument.id,
        sourceSnapshotId: current.id,
        role: "CURRENT" as const,
      };
      await db.runSnapshot.create({ data: compare });
      await db.runSnapshot.create({
        data: { ...compare, sourceSnapshotId: previous.id, role: "PREVIOUS" },
      });
      await expect(
        db.runSnapshot.create({ data: compare })
      ).rejects.toMatchObject({ code: "P2002" });
      await expect(
        db.runSnapshot.create({
          data: { ...compare, sourceDocumentId: secondDocument.id },
        })
      ).rejects.toMatchObject({ code: "P2003" });

      const proposalData = {
        approvable: true,
        maintenanceRunId: run.id,
        baselineCommitSha: baseline.policyCommitSha,
        patchLocation: "patch",
        patchSha256: "b".repeat(64),
        reportLocation: "report",
        reportSha256: "c".repeat(64),
      };
      const proposal = await db.changeProposalVersion.create({
        data: { ...proposalData, version: 1 },
      });
      const revision = await db.changeProposalVersion.create({
        data: { ...proposalData, approvable: false, version: 2 },
      });
      await db.validationAttempt.createMany({
        data: [
          {
            changeProposalVersionId: proposal.id,
            kind: "SANDBOX",
            passed: false,
            startedAt: new Date(0),
            finishedAt: new Date(0),
          },
          {
            changeProposalVersionId: proposal.id,
            kind: "SANDBOX",
            passed: true,
            finishedAt: new Date(),
          },
        ],
      });
      expect(
        await db.validationAttempt.count({
          where: { changeProposalVersionId: proposal.id },
        })
      ).toBe(2);
      await db.validationAttempt.create({
        data: {
          changeProposalVersionId: proposal.id,
          kind: "GROUND_TRUTH",
          passed: true,
          finishedAt: new Date(),
        },
      });
      expect(
        await operations.finishMaintenance(run.id, {
          status: "DONE",
          result: "VALIDATED",
        })
      ).toBe(true);

      const request = {
        reviewerId: reviewer.id,
        proposalId: proposal.id,
        environmentId: env.id,
        reason: "검증 확인",
      };
      expect(
        await operations.approve({ ...request, proposalId: revision.id })
      ).toBeNull();
      const [approved, duplicate] = await Promise.all([
        operations.approve(request),
        operations.approve(request),
      ]);
      expect(approved?.id).toBe(duplicate?.id);
      const attempt = approved!;
      expect(attempt.targetReleaseId).toBeNull();
      expect(await operations.startMaintenance(baseline.id)).toBeNull();
      await expect(
        db.reviewDecision.create({
          data: {
            reviewerId: reviewer.id,
            changeProposalVersionId: proposal.id,
            outcome: "REJECTED",
            baselineCommitSha: proposal.baselineCommitSha,
            patchSha256: proposal.patchSha256,
            reason: "중복",
          },
        })
      ).rejects.toMatchObject({ code: "P2002" });
      await expect(
        db.policyRelease.create({
          data: {
            ...seed,
            policyCommitSha: crypto.randomUUID(),
            creationPath: "CHANGE_PROPOSAL",
            originChangeProposalVersionId: revision.id,
          },
        })
      ).rejects.toMatchObject({ code: "P2003" });
      const release = await db.policyRelease.create({
        data: {
          ...seed,
          policyCommitSha: crypto.randomUUID(),
          creationPath: "CHANGE_PROPOSAL",
          originChangeProposalVersionId: proposal.id,
        },
      });
      expect(await operations.linkRelease(attempt.id, release.id)).toBe(false);
      expect(
        await operations.finishDeployment(attempt.id, "FAILED", "CI 실패")
      ).toBe(true);
      const retry = await operations.retry(
        attempt.reviewDecisionId,
        reviewer.id
      );
      expect(retry?.id).not.toBe(attempt.id);
      expect(retry?.targetReleaseId).toBeNull();
      const retryId = retry!.id;
      expect(
        await operations.recordPullRequest(retryId, 42, "a".repeat(40))
      ).toBe(true);
      expect(await operations.recordCi(retryId, "b".repeat(40), true)).toBe(
        false
      );
      expect(await operations.recordCi(retryId, "a".repeat(40), true)).toBe(
        true
      );
      expect(
        await operations.recordMerge(
          retryId,
          "b".repeat(40),
          release.policyCommitSha
        )
      ).toBe(false);
      expect(
        await operations.recordMerge(
          retryId,
          "a".repeat(40),
          release.policyCommitSha
        )
      ).toBe(true);
      expect(await operations.linkRelease(retryId, release.id)).toBe(true);
      expect(await operations.activate(retryId)).toBe(true);
      expect(await operations.activate(retryId)).toBe(false);
      await db.serviceEnvironment.update({
        where: { id: env.id },
        data: { activationGeneration: { increment: 1 } },
      });
      expect(await operations.restore(retryId)).toBe(false);
      expect(
        await operations.finishDeployment(retryId, "FAILED", "환경 세대 변경")
      ).toBe(true);
      expect(
        await operations.retry(attempt.reviewDecisionId, reviewer.id)
      ).toBeNull();
      expect(
        await db.serviceEnvironment.findUnique({ where: { id: env.id } })
      ).toMatchObject({ activeReleaseId: release.id, activationGeneration: 2 });
    } finally {
      await db.$disconnect();
    }
  }
);
