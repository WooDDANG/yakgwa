import { expect, test } from "vitest";
import { demoRuns, seedDemoRuns } from "../src/loaders/demo-run-fixture.js";
import { createMaintenanceRunViewRepository } from "../src/repositories/maintenance-run-view.js";
import { summarizeSourceChecks } from "../src/services/source-check-summary.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
  "가상 유지보수 실행 시드는 여러 번 실행해도 같고, 조회가 출처마다 v번호와 분류를 돌려준다",
  async () => {
    await withTestPrisma(async (db) => {
      await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date("2026-12-04"),
          creationPath: "INITIAL_SEED",
          coverageJson: {},
        },
      });

      await seedDemoRuns(db);
      // 두 번째 실행은 이미 있는 실행을 건드리지 않는다
      expect(await seedDemoRuns(db)).toEqual([]);

      const views = createMaintenanceRunViewRepository(db);
      const first = await views.find(demoRuns[0]!.id);
      expect(first).toMatchObject({ status: "DONE", result: "VALIDATED" });
      expect(first!.proposals).toHaveLength(1);
      const checks = summarizeSourceChecks(
        first!.sourceChecksJson,
        first!.snapshots,
        first!.sourceDocuments
      );
      expect(checks.map(({ versionLabel }) => versionLabel)).toEqual([
        "v3 → v4",
        "v1 → v2",
        "v5 → v6",
        "v2 그대로",
      ]);

      // 수정안이 없는 실행은 변경 보고서만 갖는다
      const noChange = await views.find(demoRuns[1]!.id);
      expect(noChange).toMatchObject({ result: "NO_CHANGE", proposals: [] });
      expect(noChange!.reportText).toContain("규정이 바뀐 곳은 없어요");
    });
  }
);
