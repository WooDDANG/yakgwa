import { expect, test } from "vitest";
import { createAssessmentHistoryRepository } from "../src/repositories/assessment-history.js";
import { createPolicyOperationsRepository } from "../src/repositories/policy-operations.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "익명 세션 기반 판정 이력을 저장하고 소프트 삭제 시 목록에서 숨긴다",
  async () => {
    await withTestPrisma(async (db) => {
      const repo = createAssessmentHistoryRepository(db);
      const release = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
          coverageJson: {},
        },
      });
      const sessionId = crypto.randomUUID();
      const historyId = crypto.randomUUID();
      const medicationId = crypto.randomUUID();
      await repo.save(
        sessionId,
        { destination: "JP", medications: [{ medicationId, quantity: 1 }] },
        {
          historyId,
          origin: "KR",
          destination: "JP",
          assessedAt: new Date().toISOString(),
          policyVersion: release.id,
          policyCommitSha: release.policyCommitSha,
          medicationDataVersion: crypto.randomUUID(),
          reviewedOn: "2026-12-04",
          referenceSources: [],
          medications: [],
          counts: {
            NO_RESTRICTION_FOUND: 0,
            APPROVAL_REQUIRED: 0,
            PROHIBITED: 0,
            UNKNOWN: 0,
          },
          ingredientTotals: [],
          ingredientDecisions: [],
          questions: [],
          coverage: { complete: true, areas: [] },
          scope: { included: [], excluded: "" },
          disclaimer: "안내",
        },
        crypto.randomUUID()
      );
      expect(await repo.find(sessionId, historyId)).not.toBeNull();
      expect(await repo.find(crypto.randomUUID(), historyId)).toBeNull();
      expect(await repo.remove(sessionId, historyId)).toBe(true);
      expect(await repo.list(sessionId, 10)).toEqual([]);
    });
  }
);

test.skipIf(!databaseUrl)(
  "유지보수 실행·수정안 버전과 릴리스 출처 CHECK 제약을 검증한다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const seed = {
        policyCommitSha: crypto.randomUUID(),
        reviewedOn: new Date(),
        creationPath: "INITIAL_SEED" as const,
        coverageJson: {},
      };
      const baseline = await db.policyRelease.create({ data: seed });
      await db.maintenanceRun.updateMany({
        where: { status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "ERROR",
          errorCode: "TEST_RESET",
          finishedAt: new Date(),
        },
      });
      const started = await operations.startMaintenance(baseline.id);
      expect(started).not.toBeNull();
      const run = started!;
      expect(await operations.startMaintenance(baseline.id)).toBeNull();

      const proposal = await db.changeProposalVersion.create({
        data: {
          approvable: true,
          maintenanceRunId: run.id,
          version: 1,
          baselineCommitSha: baseline.policyCommitSha,
          proposalJson: { run_id: run.id },
          patchText: "patch",
          patchSha256: "b".repeat(64),
          reportText: "report",
          reportSha256: "c".repeat(64),
          validationsJson: [],
        },
      });
      expect(
        await operations.finishMaintenance(run.id, {
          status: "ERROR",
          errorCode: "TEST_DONE",
        })
      ).toBe(true);

      // CHANGE_PROPOSAL인데 originChangeProposalVersionId가 없으면 CHECK 제약으로 거절된다.
      await expect(
        db.policyRelease.create({
          data: {
            ...seed,
            policyCommitSha: crypto.randomUUID(),
            creationPath: "CHANGE_PROPOSAL",
          },
        })
      ).rejects.toThrow();

      // 수정안 버전을 연결한 CHANGE_PROPOSAL 릴리스는 생성된다.
      const nextRelease = await db.policyRelease.create({
        data: {
          ...seed,
          policyCommitSha: crypto.randomUUID(),
          creationPath: "CHANGE_PROPOSAL",
          originChangeProposalVersionId: proposal.id,
        },
      });
      expect(nextRelease.originChangeProposalVersionId).toBe(proposal.id);
    });
  }
);
