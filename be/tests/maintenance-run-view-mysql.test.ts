import { expect, test } from "vitest";
import { createMaintenanceRunViewRepository } from "../src/repositories/maintenance-run-view.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "시연용 조회는 실행을 최근 순서로 읽고 이벤트를 순번대로 돌려주며 관리자 값을 싣지 않는다",
  async () => {
    await withTestPrisma(async (db) => {
      const baseline = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
        },
      });
      const older = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "DONE",
          result: "NO_CHANGE",
          inputKind: "official_sources",
          target: "backend",
          startedAt: new Date("2030-01-01T00:00:00Z"),
          finishedAt: new Date("2030-01-01T00:05:00Z"),
        },
      });
      const newer = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "RUNNING",
          inputKind: "official_sources",
          target: "backend",
          startedAt: new Date("2030-01-02T00:00:00Z"),
        },
      });
      await db.maintenanceRunEvent.createMany({
        data: [
          ["BASELINE", "기준 검증"],
          ["CHECKING_SOURCES", "공식 출처 점검"],
        ].map(([stage, message], seq) => ({
          maintenanceRunId: newer.id,
          seq,
          occurredAt: new Date(`2030-01-02T00:0${seq}:00Z`),
          stage: stage!,
          message: message!,
        })),
      });

      const views = createMaintenanceRunViewRepository(db);
      const listed = await views.listRecent(50);
      const ids = listed.map(({ id }) => id);
      expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
      expect(listed.find(({ id }) => id === newer.id)).toMatchObject({
        status: "RUNNING",
        eventCount: 2,
        latestStage: "CHECKING_SOURCES",
      });
      expect(listed.find(({ id }) => id === older.id)).toMatchObject({
        result: "NO_CHANGE",
        eventCount: 0,
        latestStage: null,
      });
      expect(await views.listRecent(1)).toHaveLength(1);

      const found = await views.find(newer.id);
      expect(found?.events.map(({ seq, stage }) => [seq, stage])).toEqual([
        [0, "BASELINE"],
        [1, "CHECKING_SOURCES"],
      ]);
      expect(found).toMatchObject({
        eventCount: 2,
        latestStage: "CHECKING_SOURCES",
      });
      expect(found).not.toHaveProperty("startedById");
      expect(await views.find(crypto.randomUUID())).toBeNull();
    });
  }
);
