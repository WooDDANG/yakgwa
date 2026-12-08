import { expect, test } from "vitest";
import { createAssessmentRepository } from "../src/repositories/assessment.js";
import { createDebugRepository } from "../src/repositories/debug.js";
import { recordAssessmentWithTrace } from "../src/services/assessment-persistence.js";
import { withTestPrisma } from "./support/mysql.js";

const appUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!appUrl)(
  "앱 DB의 debug_trace에 실행 단계를 남기고 기록 장애 중에도 이력을 저장한다",
  async () => {
    await withTestPrisma(async (db) => {
      const assessments = createAssessmentRepository(db);
      const debug = createDebugRepository(db);
      const release = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
          coverageJson: {},
        },
      });
      const snapshot = {
        sessionId: crypto.randomUUID(),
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
        await db.assessmentHistory.findUnique({
          where: { id: pending.history.id },
        })
      ).not.toBeNull();
      finishDebug();
      await expect(pending.debugRecording).resolves.toMatchObject({
        status: "recorded",
      });

      const saved = await recordAssessmentWithTrace(
        assessments,
        { record: () => Promise.reject(new Error("debug unavailable")) },
        { ...snapshot, traceId: crypto.randomUUID() },
        trace
      );
      await expect(saved.debugRecording).resolves.toMatchObject({
        status: "unavailable",
      });
      expect(
        await db.assessmentHistory.findUnique({
          where: { id: saved.history.id },
        })
      ).toMatchObject({ result: snapshot.result });
    });
  }
);
