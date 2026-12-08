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
