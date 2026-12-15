import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { createJudgementSessionRepository } from "../src/repositories/judgement-session.js";
import { withTestPrisma } from "./support/mysql.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const rollback = new Error("테스트 데이터 롤백");

test.skipIf(!databaseUrl)(
  "판정 세션을 MySQL에 저장하고 이어 쓰며, 만료된 세션만 지운다",
  async () => {
    await withTestPrisma(async (prisma) => {
      await expect(
        prisma.$transaction(async (db) => {
          const release = await db.policyRelease.create({
            data: {
              policyCommitSha: randomUUID().replaceAll("-", ""),
              reviewedOn: new Date("2026-12-07"),
              creationPath: "INITIAL_SEED",
              coverageJson: {},
            },
          });
          const sessions = createJudgementSessionRepository(db);
          const medicationId = randomUUID();
          const questionId = `medication.dailyDose:${medicationId}`;
          const lastInput = {
            destination: "JP",
            medications: [{ medicationId, quantity: 60, unit: "tablet" }],
          };
          const alive = {
            id: randomUUID(),
            policyVersion: release.id,
            issuedQuestionIds: [questionId],
            lastInput,
            expiresAt: new Date("2999-01-01T00:00:00Z"),
          };
          const expired = {
            ...alive,
            id: randomUUID(),
            expiresAt: new Date("2000-01-01T00:00:00Z"),
          };
          await sessions.create(alive);
          await sessions.create(expired);

          expect(await sessions.find(alive.id)).toEqual(alive);
          expect(await sessions.find(randomUUID())).toBeNull();

          const answered = {
            ...lastInput,
            answers: [{ questionId, value: { amount: 2 } }],
          };
          const policyVersion = "b".repeat(64);
          await sessions.update(alive.id, {
            policyVersion,
            issuedQuestionIds: [],
            lastInput: answered,
          });
          // 만료 시각은 바꾸지 않는다.
          expect(await sessions.find(alive.id)).toEqual({
            ...alive,
            policyVersion,
            issuedQuestionIds: [],
            lastInput: answered,
          });

          expect(
            await sessions.deleteExpired(new Date("2026-12-07T00:00:00Z"))
          ).toBeGreaterThanOrEqual(1);
          expect(await sessions.find(expired.id)).toBeNull();
          expect(await sessions.find(alive.id)).not.toBeNull();
          throw rollback;
        })
      ).rejects.toBe(rollback);
    });
  }
);
