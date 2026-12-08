import { expect, test } from "vitest";
import type { HarnessRun } from "../src/entity/maintenance-run.js";
import { createPolicyOperationsRepository } from "../src/repositories/policy-operations.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

const harnessRun = (id: string, change: Partial<HarnessRun> = {}) =>
  ({
    runId: id,
    status: "RUNNING",
    inputKind: "official_sources",
    target: "backend",
    result: null,
    approvable: null,
    errorMessage: null,
    finishedAt: null,
    events: [
      { at: new Date("2026-12-08T01:00:00Z"), stage: "BASELINE", message: "a" },
      {
        at: new Date("2026-12-08T01:01:00Z"),
        stage: "VALIDATING",
        message: "b",
      },
    ],
    ...change,
  }) satisfies HarnessRun;

async function release(
  db: Parameters<Parameters<typeof withTestPrisma>[0]>[0]
) {
  return db.policyRelease.create({
    data: {
      policyCommitSha: crypto.randomUUID(),
      reviewedOn: new Date(),
      creationPath: "INITIAL_SEED",
    },
  });
}

test.skipIf(!databaseUrl)(
  "AI 상태를 되풀이해 저장해도 이벤트는 순번마다 한 행이고, 끝나면 결과를 남기고 잠금을 푼다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const admin = await db.userAccount.create({
        data: { accessGrant: { create: {} } },
      });
      const id = crypto.randomUUID();
      await db.policyOperationLock.updateMany({
        data: { maintenanceRunId: null, deploymentAttemptId: null },
      });
      const started = await operations.startMaintenance(baseline.id, {
        id,
        inputKind: "official_sources",
        target: "backend",
        startedById: admin.id,
      });
      expect(started).toMatchObject({ id, startedById: admin.id });
      // 시작 중에는 다른 실행을 시작하지 못한다.
      expect(await operations.startMaintenance(baseline.id)).toBeNull();

      const first = await operations.recordMaintenance(id, harnessRun(id));
      const again = await operations.recordMaintenance(id, harnessRun(id));
      expect(again).toEqual(first);
      expect(again).toMatchObject({ status: "RUNNING", eventCount: 2 });
      expect(
        await db.maintenanceRunEvent.findMany({
          where: { maintenanceRunId: id },
          orderBy: { seq: "asc" },
        })
      ).toMatchObject([
        { seq: 0, stage: "BASELINE", message: "a" },
        { seq: 1, stage: "VALIDATING", message: "b" },
      ]);

      const finished = harnessRun(id, {
        status: "DONE",
        result: "VALIDATED",
        approvable: true,
        finishedAt: new Date("2026-12-08T01:05:00Z"),
      });
      expect(await operations.recordMaintenance(id, finished)).toMatchObject({
        status: "DONE",
        result: "VALIDATED",
        approvable: true,
        eventCount: 2,
        finishedAt: new Date("2026-12-08T01:05:00Z"),
      });
      // 끝난 실행은 늦게 온 이전 상태로 되돌아가지 않는다.
      expect(
        await operations.recordMaintenance(id, harnessRun(id))
      ).toMatchObject({ status: "DONE", result: "VALIDATED" });
      expect(
        (await db.policyOperationLock.findUniqueOrThrow({ where: { id: 1 } }))
          .maintenanceRunId
      ).toBeNull();
      expect(
        await operations.recordMaintenance(crypto.randomUUID(), finished)
      ).toBeNull();
    });
  }
);

test.skipIf(!databaseUrl)(
  "같은 (실행 ID, 순번) 이벤트를 두 번 넣으면 한 행만 남고, 계약에 없는 값은 거절한다",
  async () => {
    await withTestPrisma(async (db) => {
      const baseline = await release(db);
      const run = await db.maintenanceRun.create({
        data: { baselineReleaseId: baseline.id },
      });
      const event = {
        maintenanceRunId: run.id,
        seq: 0,
        occurredAt: new Date(),
        stage: "ROUTING",
        message: "경로",
      };
      await db.maintenanceRunEvent.create({ data: event });
      await expect(
        db.maintenanceRunEvent.create({ data: event })
      ).rejects.toMatchObject({ code: "P2002" });
      await db.maintenanceRunEvent.createMany({
        data: [event],
        skipDuplicates: true,
      });
      expect(
        await db.maintenanceRunEvent.count({
          where: { maintenanceRunId: run.id },
        })
      ).toBe(1);

      await expect(
        db.maintenanceRunEvent.create({
          data: { ...event, seq: 1, stage: "UNKNOWN_STAGE" },
        })
      ).rejects.toThrow();
      await expect(
        db.maintenanceRun.create({
          data: { baselineReleaseId: baseline.id, inputKind: "unknown" },
        })
      ).rejects.toThrow();
      await expect(
        db.maintenanceRun.create({
          data: {
            baselineReleaseId: baseline.id,
            startedById: crypto.randomUUID(),
          },
        })
      ).rejects.toMatchObject({ code: "P2003" });
    });
  }
);

test.skipIf(!databaseUrl)(
  "수정안을 저장하면 버전 1번·검증 시도·스냅샷이 한 번에 남고, 다시 저장해도 늘지 않는다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const sourceId = `src-${crypto.randomUUID()}`;
      await db.sourceDocument.create({
        data: { id: sourceId, authority: "기관", url: "https://example.test/" },
      });
      const run = await db.maintenanceRun.create({
        data: { baselineReleaseId: baseline.id },
      });
      const previous = "1".repeat(64);
      const current = "2".repeat(64);
      const refs = [
        { sourceId, sha256: current },
        { sourceId, sha256: previous },
        { sourceId: "unknown-source", sha256: current },
      ];
      expect(await operations.checkSnapshots(refs)).toEqual({
        unknownSources: ["unknown-source"],
        missing: refs.slice(0, 2),
      });

      const output = {
        runId: run.id,
        baseCommit: null,
        proposalJson: { run_id: run.id, status: "VALIDATED" },
        patchText: "diff",
        patchSha256: "a".repeat(64),
        reportText: "보고서",
        reportSha256: "b".repeat(64),
        approvable: true,
        sourceChecksJson: null,
        snapshots: [
          {
            sourceId,
            fetchedAt: new Date("2026-12-08T00:50:00Z"),
            previousHash: previous,
            newHash: current,
          },
        ],
        validationAttempts: [
          {
            kind: "SANDBOX" as const,
            startedAt: new Date("2026-12-08T01:00:00Z"),
            finishedAt: new Date("2026-12-08T01:02:00Z"),
            ok: true,
            logSha256: "c".repeat(64),
            raw: { kind: "SANDBOX", log_path: "logs/01-sandbox.json" },
          },
        ],
      };
      // 확인하지 못한 원문 스냅샷이 있으면 저장하지 않는다
      expect(await operations.storeProposal(output, [])).toBe(
        "snapshot_unverified"
      );
      expect(
        await db.changeProposalVersion.count({
          where: { maintenanceRunId: run.id },
        })
      ).toBe(0);

      expect(
        await operations.storeProposal(
          { ...output, baseCommit: "f".repeat(40) },
          [...refs.slice(0, 2)]
        )
      ).toBe("base_commit_mismatch");
      expect(await operations.storeProposal(output, refs.slice(0, 2))).toBe(
        "stored"
      );
      expect(await operations.storeProposal(output, [])).toBe("exists");

      const versions = await db.changeProposalVersion.findMany({
        where: { maintenanceRunId: run.id },
        include: { validations: true },
      });
      expect(versions).toHaveLength(1);
      expect(versions[0]).toMatchObject({
        version: 1,
        baselineCommitSha: baseline.policyCommitSha,
        patchText: "diff",
        reportText: "보고서",
        approvable: true,
        proposalJson: { run_id: run.id },
        validations: [
          {
            kind: "SANDBOX",
            passed: true,
            resultSha256: "c".repeat(64),
            resultJson: { log_path: "logs/01-sandbox.json" },
          },
        ],
      });
      expect(
        await db.runSnapshot.findMany({
          where: { maintenanceRunId: run.id },
          orderBy: { role: "asc" },
        })
      ).toMatchObject([
        { sourceDocumentId: sourceId, role: "PREVIOUS" },
        { sourceDocumentId: sourceId, role: "CURRENT" },
      ]);
      expect(await operations.checkSnapshots(refs.slice(0, 2))).toEqual({
        unknownSources: [],
        missing: [],
      });
      expect(await operations.findMaintenance(run.id)).toMatchObject({
        approvable: true,
        outputsStored: true,
      });
    });
  }
);

test.skipIf(!databaseUrl)(
  "변경 보고서만 남기는 실행과 산출물이 틀린 실행은 수정안 버전 없이 닫힌다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const reported = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "DONE",
          result: "NO_CHANGE",
        },
      });
      expect(await operations.storeReport(reported.id, "변경 없음", null)).toBe(
        true
      );
      expect(await operations.findMaintenance(reported.id)).toMatchObject({
        outputsStored: true,
      });
      // 저장한 실행은 산출물 오류로 바꾸지 않는다
      expect(
        await operations.failMaintenanceOutput(reported.id, {
          errorCode: "X",
          errorMessage: "x",
        })
      ).toBe(false);

      const broken = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "DONE",
          result: "VALIDATED",
        },
      });
      expect(
        await operations.failMaintenanceOutput(broken.id, {
          errorCode: "PROPOSAL_HASH_MISMATCH",
          errorMessage: "해시가 다르다",
        })
      ).toBe(true);
      expect(await operations.findMaintenance(broken.id)).toMatchObject({
        status: "ERROR",
        result: null,
        approvable: false,
        errorMessage: "해시가 다르다",
      });
      expect(
        await db.changeProposalVersion.count({
          where: { maintenanceRunId: broken.id },
        })
      ).toBe(0);
    });
  }
);
