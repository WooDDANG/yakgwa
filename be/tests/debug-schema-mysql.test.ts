import { expect, test } from "vitest";
import { createAssessmentHistoryRepository } from "../src/repositories/assessment-history.js";
import { createDebugRepository } from "../src/repositories/debug.js";
import { createAssessmentHistory } from "../src/services/assessment-history.js";
import { withTestPrisma } from "./support/mysql.js";

const appUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!appUrl)(
  "앱 DB의 debug_trace에 실행 단계를 남기고 기록 장애 중에도 이력을 저장한다",
  async () => {
    await withTestPrisma(async (db) => {
      const repo = createAssessmentHistoryRepository(db);
      const debug = createDebugRepository(db);
      const release = await db.policyRelease.create({
        data: {
          policyCommitSha: crypto.randomUUID(),
          reviewedOn: new Date(),
          creationPath: "INITIAL_SEED",
          coverageJson: {},
        },
      });
      const sessionId = crypto.randomUUID();
      const input = {
        destination: "JP",
        medications: [{ medicationId: crypto.randomUUID(), quantity: 1 }],
      };
      const result = {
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

      const history = createAssessmentHistory(repo, debug);
      const recorded = await history.record(sessionId, input, result, trace);
      await history.drainDebugWrites();
      const { traceId } = await db.assessmentHistory.findUniqueOrThrow({
        where: { id: recorded.historyId },
        select: { traceId: true },
      });
      expect(
        await db.debugTrace.findUnique({ where: { traceId } })
      ).toMatchObject({
        policyReleaseId: release.id,
        eventsJson: [
          expect.objectContaining({ stage: "decision", durationMs: 5 }),
        ],
      });

      let finishDebug!: () => void;
      const delayed = new Promise<void>((resolve) => {
        finishDebug = resolve;
      });
      const delayedHistory = createAssessmentHistory(repo, {
        record: () => delayed,
      });
      const pending = await delayedHistory.record(
        sessionId,
        input,
        result,
        trace
      );
      expect(
        await db.assessmentHistory.findUnique({
          where: { id: pending.historyId },
        })
      ).not.toBeNull();
      finishDebug();
      await delayedHistory.drainDebugWrites();

      const failingHistory = createAssessmentHistory(repo, {
        record: () => Promise.reject(new Error("debug unavailable")),
      });
      const saved = await failingHistory.record(
        sessionId,
        input,
        result,
        trace
      );
      await failingHistory.drainDebugWrites();
      expect(
        await db.assessmentHistory.findUnique({
          where: { id: saved.historyId },
        })
      ).not.toBeNull();
    });
  }
);
