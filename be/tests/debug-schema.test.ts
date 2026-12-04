import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { expect, test } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { createAssessmentRepository } from "../src/repositories/assessment.js";
import { createDebugRepository } from "../src/repositories/debug.js";
import { recordAssessmentWithTrace } from "../src/services/assessment-persistence.js";

const appUrl = process.env.TEST_DATABASE_URL;
const debugUrl = process.env.TEST_DEBUG_DATABASE_URL;

test.skipIf(!appUrl || !debugUrl)(
  "별도 DB에 실행 단계를 남기고 디버깅 DB 장애 중에도 이력을 저장한다",
  async () => {
    const db = new PrismaClient({ adapter: new PrismaMariaDb(appUrl!) });
    const debug = createDebugRepository(debugUrl!);
    const offline = createDebugRepository(
      "mysql://unavailable@127.0.0.1:1/unavailable?acquireTimeout=250&connectTimeout=250"
    );
    try {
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
        userId: owner.id,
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
      expect(recorded.debugStatus).toBe("recorded");
      expect(await debug.find(snapshot.traceId)).toMatchObject({
        policyReleaseId: release.id,
        events: [{ stage: "decision", durationMs: 5 }],
      });

      const saved = await recordAssessmentWithTrace(
        assessments,
        offline,
        { ...snapshot, traceId: crypto.randomUUID() },
        trace
      );
      expect(saved.debugStatus).toBe("unavailable");
      expect(
        await assessments.findOwned(owner.id, saved.history.id)
      ).toMatchObject({ result: snapshot.result });
    } finally {
      await Promise.all([db.$disconnect(), debug.close(), offline.close()]);
    }
  }
);
