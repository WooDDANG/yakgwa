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
      coverageJson: {},
    },
  });
}

test.skipIf(!databaseUrl)(
  "AI 상태를 되풀이해 저장해도 이벤트는 순번마다 한 건이고, 끝나면 결과를 남긴다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const id = crypto.randomUUID();
      await db.maintenanceRun.updateMany({
        where: { status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "ERROR",
          errorCode: "TEST_RESET",
          finishedAt: new Date(),
        },
      });
      const started = await operations.startMaintenance(baseline.id, {
        id,
        inputKind: "official_sources",
        target: "backend",
      });
      expect(started).toMatchObject({ id });
      // 진행 중이어도 다른 실행을 시작할 수 있다.
      expect(await operations.startMaintenance(baseline.id)).toMatchObject({
        status: "RUNNING",
      });

      const first = await operations.recordMaintenance(id, harnessRun(id));
      const again = await operations.recordMaintenance(id, harnessRun(id));
      expect(again).toEqual(first);
      expect(again).toMatchObject({ status: "RUNNING", eventCount: 2 });
      const stored = await db.maintenanceRun.findUniqueOrThrow({
        where: { id },
      });
      expect(stored.eventsJson).toMatchObject([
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
        await operations.recordMaintenance(crypto.randomUUID(), finished)
      ).toBeNull();
    });
  }
);

test.skipIf(!databaseUrl)(
  "계약에 없는 input_kind 값은 DB CHECK 제약이 거절한다",
  async () => {
    await withTestPrisma(async (db) => {
      const baseline = await release(db);
      await expect(
        db.maintenanceRun.create({
          data: {
            baselineReleaseId: baseline.id,
            inputKind: "unknown",
            eventsJson: [],
            snapshotsJson: [],
          },
        })
      ).rejects.toThrow();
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
        data: {
          baselineReleaseId: baseline.id,
          eventsJson: [],
          snapshotsJson: [],
        },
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
      });
      expect(versions).toHaveLength(1);
      expect(versions[0]).toMatchObject({
        version: 1,
        baselineCommitSha: baseline.policyCommitSha,
        patchText: "diff",
        reportText: "보고서",
        approvable: true,
        proposalJson: { run_id: run.id },
        validationsJson: [
          {
            kind: "SANDBOX",
            passed: true,
            resultSha256: "c".repeat(64),
            resultJson: { log_path: "logs/01-sandbox.json" },
          },
        ],
      });
      const updatedRun = await db.maintenanceRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(updatedRun.snapshotsJson).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            sourceDocumentId: sourceId,
            role: "PREVIOUS",
          }),
          expect.objectContaining({
            sourceDocumentId: sourceId,
            role: "CURRENT",
          }),
        ])
      );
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
  "이전 판은 새 판보다 먼저 확보한 것으로 저장한다(화면의 버전 번호는 확보한 순서다)",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const sourceId = `src-${crypto.randomUUID()}`;
      await db.sourceDocument.create({
        data: { id: sourceId, authority: "기관", url: "https://example.test/" },
      });
      const store = async (
        previousHash: string,
        newHash: string,
        fetchedAt: string
      ) => {
        const run = await db.maintenanceRun.create({
          data: {
            baselineReleaseId: baseline.id,
            eventsJson: [],
            snapshotsJson: [],
          },
        });
        return operations.storeProposal(
          {
            runId: run.id,
            baseCommit: null,
            proposalJson: {},
            patchText: "",
            patchSha256: "a".repeat(64),
            reportText: "",
            reportSha256: "b".repeat(64),
            approvable: false,
            sourceChecksJson: null,
            snapshots: [
              {
                sourceId,
                fetchedAt: new Date(fetchedAt),
                previousHash,
                newHash,
              },
            ],
            validationAttempts: [],
          },
          [previousHash, newHash].map((sha256) => ({ sourceId, sha256 }))
        );
      };
      const [oldest, middle, newest] = ["1", "2", "3"].map((digit) =>
        digit.repeat(64)
      ) as [string, string, string];

      // 두 판을 처음 함께 저장할 때
      expect(await store(middle, newest, "2026-12-08T00:50:00Z")).toBe(
        "stored"
      );
      // 새 판은 이미 알고 이전 판만 처음 볼 때
      expect(await store(oldest, middle, "2026-12-09T00:50:00Z")).toBe(
        "stored"
      );

      const snapshots = await db.sourceSnapshot.findMany({
        where: { sourceDocumentId: sourceId },
        orderBy: { capturedAt: "asc" },
      });
      expect(snapshots.map(({ sourceSha256 }) => sourceSha256)).toEqual([
        oldest,
        middle,
        newest,
      ]);
      const times = snapshots.map(({ capturedAt }) => capturedAt.getTime());
      expect(new Set(times).size).toBe(3);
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
          eventsJson: [],
          snapshotsJson: [],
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
          eventsJson: [],
          snapshotsJson: [],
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

test.skipIf(!databaseUrl)(
  "같은 출처를 동시에 점검한 두 실행이 같은 판을 두 번 만들지 않는다",
  async () => {
    await withTestPrisma(async (db) => {
      const operations = createPolicyOperationsRepository(db);
      const baseline = await release(db);
      const sourceId = `src-${crypto.randomUUID()}`;
      await db.sourceDocument.create({
        data: { id: sourceId, authority: "기관", url: "https://example.test/" },
      });
      const previous = "1".repeat(64);
      const current = "2".repeat(64);
      const store = async () => {
        const run = await operations.startMaintenance(baseline.id);
        return operations.storeProposal(
          {
            runId: run.id,
            baseCommit: null,
            proposalJson: {},
            patchText: "",
            patchSha256: "a".repeat(64),
            reportText: "",
            reportSha256: "b".repeat(64),
            approvable: false,
            sourceChecksJson: null,
            snapshots: [
              {
                sourceId,
                fetchedAt: new Date("2026-12-08T00:50:00Z"),
                previousHash: previous,
                newHash: current,
              },
            ],
            validationAttempts: [],
          },
          [previous, current].map((sha256) => ({ sourceId, sha256 }))
        );
      };
      expect(await Promise.all([store(), store(), store()])).toEqual([
        "stored",
        "stored",
        "stored",
      ]);
      expect(
        await db.sourceSnapshot.count({ where: { sourceDocumentId: sourceId } })
      ).toBe(2);
    });
  }
);
