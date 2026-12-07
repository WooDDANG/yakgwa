import { z } from "zod";
import { storedAssessmentInput } from "../entity/assessment-history.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { JudgementSessionRepository } from "../services/judgement-session.js";

const storedQuestionIds = z.array(z.string());

/** 내부 값을 JSON 열에 쓸 값으로 바꾼다. undefined 필드는 저장하지 않는다. */
function jsonValue(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function createJudgementSessionRepository(
  prisma: Pick<PrismaClient, "judgementSession">
): JudgementSessionRepository {
  return {
    async find(id) {
      const row = await prisma.judgementSession.findUnique({ where: { id } });
      if (!row) return null;
      const issued = storedQuestionIds.safeParse(row.issuedQuestionIds);
      const lastInput = storedAssessmentInput.safeParse(row.lastInput);
      // 형식이 깨진 세션은 이어 쓸 수 없으므로 없는 세션으로 다룬다.
      if (!issued.success || !lastInput.success) return null;
      return {
        id: row.id,
        policyVersion: row.policyReleaseId,
        issuedQuestionIds: issued.data,
        lastInput: lastInput.data,
        expiresAt: row.expiresAt,
      };
    },
    async create(session) {
      await prisma.judgementSession.create({
        data: {
          id: session.id,
          policyReleaseId: session.policyVersion,
          issuedQuestionIds: session.issuedQuestionIds,
          lastInput: jsonValue(session.lastInput),
          expiresAt: session.expiresAt,
        },
      });
    },
    async update(id, { issuedQuestionIds, lastInput }) {
      await prisma.judgementSession.update({
        where: { id },
        data: { issuedQuestionIds, lastInput: jsonValue(lastInput) },
      });
    },
    async deleteExpired(now) {
      const { count } = await prisma.judgementSession.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      return count;
    },
  };
}
