import { expect, test } from "vitest";
import { createAssessmentRepository } from "../src/repositories/assessment.js";
import { createDebugRepository } from "../src/repositories/debug.js";
import { recordAssessmentWithTrace } from "../src/services/assessment-persistence.js";
import { withTestPrisma } from "./support/mysql.js";

const appUrl = process.env.TEST_DATABASE_URL;
const debugUrl = process.env.TEST_DEBUG_DATABASE_URL;

test.skipIf(!appUrl || !debugUrl)(
  "별도 DB에 실행 단계를 남기고 디버깅 DB 장애 중에도 이력을 저장한다",
  async () => {
    const debug = createDebugRepository(debugUrl!);
    const offline = createDebugRepository(
      "mysql://unavailable@127.0.0.1:1/unavailable?acquireTimeout=250&connectTimeout=250"
    );
    try {
      await withTestPrisma(async (db) => {
        const assessments = createAssessmentRepository(db);
        const owner = await db.userAccount.create({ data: {} });
        const release = await db.policyRelease.create({
          data: {
            policyCommitSha: crypto.randomUUID(),
            reviewedOn: new Date(),
            creationPath: "INITIAL_SEED",
          },
        });
        const snapshot = {
          sessionId: crypto.randomUUID(),
          userId: owner.id,
          origin: "KR",
          destination: "JP",
          policyReleaseId: release.id,
          traceId: crypto.randomUUID(),
          input: { quantity: 1 },
          result: { status: "UNKNOWN" },
          evidence: [],
        };
        const trace = {
          startedAt: new Date(),
          durationMs: 10,
          outcome: "UNKNOWN",
          events: [
            {
              stage: "decision",
              occurredAt: new Date(),
              durationMs: 5,
              errorCode: null,
            },
          ],
        };
        const recorded = await recordAssessmentWithTrace(
          assessments,
          debug,
          snapshot,
          trace
        );
        await expect(recorded.debugRecording).resolves.toMatchObject({
          status: "recorded",
        });
        expect(await debug.find(snapshot.traceId)).toMatchObject({
          policyReleaseId: release.id,
          events: [{ stage: "decision", durationMs: 5 }],
        });

        let finishDebug!: () => void;
        const delayed = new Promise<void>((resolve) => {
          finishDebug = resolve;
        });
        const pending = await recordAssessmentWithTrace(
          assessments,
          { record: () => delayed },
          { ...snapshot, traceId: crypto.randomUUID() },
          trace
        );
        expect(
          await assessments.findOwned(owner.id, pending.history.id)
        ).not.toBeNull();
        finishDebug();
        await expect(pending.debugRecording).resolves.toMatchObject({
          status: "recorded",
        });

        const saved = await recordAssessmentWithTrace(
          assessments,
          offline,
          { ...snapshot, traceId: crypto.randomUUID() },
          trace
        );
        await expect(saved.debugRecording).resolves.toMatchObject({
          status: "unavailable",
        });
        expect(
          await assessments.findOwned(owner.id, saved.history.id)
        ).toMatchObject({ result: snapshot.result });
      });
    } finally {
      await Promise.all([debug.close(), offline.close()]);
    }
  }
);
