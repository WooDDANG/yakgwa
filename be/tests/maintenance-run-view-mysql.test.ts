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

test.skipIf(!databaseUrl)(
  "상세는 수정안 버전·검증 시도·비교한 원문 스냅샷·재검증 연결을 읽고, 수정안이 없는 실행은 변경 보고서만 돌려준다",
  async () => {
    await withTestPrisma(async (db) => {
      const baseline = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
        },
      });
      const sourceId = crypto.randomUUID();
      await db.sourceDocument.create({
        data: {
          id: sourceId,
          authority: "기관",
          url: "https://example.test/r",
        },
      });
      const sha = "a".repeat(64);
      const snapshot = await db.sourceSnapshot.create({
        data: {
          sourceDocumentId: sourceId,
          capturedAt: new Date("2030-01-01T00:00:00Z"),
          sourceLocation: `sha256:${sha}`,
          sourceSha256: sha,
        },
      });

      const original = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "DONE",
          result: "VALIDATED",
          reportText: "수정안 버전이 있으면 쓰지 않는 보고서",
        },
      });
      await db.runSnapshot.create({
        data: {
          maintenanceRunId: original.id,
          sourceDocumentId: sourceId,
          sourceSnapshotId: snapshot.id,
          role: "CURRENT",
        },
      });
      const stored = await db.changeProposalVersion.create({
        data: {
          maintenanceRunId: original.id,
          version: 1,
          baselineCommitSha: baseline.policyCommitSha,
          proposalJson: { run_id: original.id },
          patchText: "diff --git a/x b/x",
          patchSha256: "b".repeat(64),
          reportText: "# 보고서",
          reportSha256: "c".repeat(64),
          approvable: false,
        },
      });
      await db.validationAttempt.createMany({
        data: [
          {
            changeProposalVersionId: stored.id,
            kind: "CODE_PATCH",
            passed: true,
            startedAt: new Date("2030-01-01T00:01:00Z"),
            finishedAt: new Date("2030-01-01T00:02:00Z"),
            resultJson: { delta: "D1", attempt: 1 },
          },
          {
            changeProposalVersionId: stored.id,
            kind: "BASELINE",
            passed: true,
            startedAt: new Date("2030-01-01T00:00:00Z"),
            finishedAt: new Date("2030-01-01T00:01:00Z"),
          },
        ],
      });
      const again = await db.maintenanceRun.create({
        data: {
          baselineReleaseId: baseline.id,
          status: "DONE",
          result: "NO_CHANGE",
          inputKind: "revalidation",
          reportText: "변경 없음 보고서",
          revalidatesProposalId: stored.id,
        },
      });

      const views = createMaintenanceRunViewRepository(db);
      const found = await views.find(original.id);
      expect(found?.reportText).toBeNull();
      expect(found?.snapshots).toEqual([
        {
          sourceId,
          sourceUrl: "https://example.test/r",
          role: "CURRENT",
          sha256: sha,
          capturedAt: new Date("2030-01-01T00:00:00Z"),
        },
      ]);
      expect(found?.proposals).toHaveLength(1);
      expect(found?.proposals[0]).toMatchObject({
        version: 1,
        approvable: false,
        patchText: "diff --git a/x b/x",
        reportText: "# 보고서",
        revalidatedByRunIds: [again.id],
      });
      expect(
        found?.proposals[0]?.validationAttempts.map(
          ({ kind, delta, attempt }) => [kind, delta, attempt]
        )
      ).toEqual(
        expect.arrayContaining([
          ["BASELINE", null, null],
          ["CODE_PATCH", "D1", 1],
        ])
      );

      const revalidation = await views.find(again.id);
      expect(revalidation).toMatchObject({
        reportText: "변경 없음 보고서",
        proposals: [],
        revalidates: { runId: original.id, version: 1 },
      });
    });
  }
);
