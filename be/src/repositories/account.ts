import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { accountOwner } from "../entity/account.js";
import type { AccountRepository } from "../services/account.js";

const select = {
  id: true,
  email: true,
  name: true,
  profileMascot: true,
  noticeAcknowledged: true,
} as const;

export function createAccountRepository(
  prisma: PrismaClient
): AccountRepository {
  return {
    async create(data) {
      try {
        return await prisma.account.create({ data, select });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
          return null;
        throw error;
      }
    },
    findByEmail: (email) => prisma.account.findUnique({ where: { email } }),
    find: (id) => prisma.account.findUnique({ where: { id }, select }),
    async updateProfile(id, patch) {
      const data: Prisma.AccountUpdateManyMutationInput = {};
      if (patch.name !== undefined) data.name = patch.name;
      if (patch.profileMascot !== undefined)
        data.profileMascot = patch.profileMascot;
      if (patch.noticeAcknowledged !== undefined)
        data.noticeAcknowledged = patch.noticeAcknowledged;
      const { count } = await prisma.account.updateMany({
        where: { id },
        data,
      });
      return count === 1
        ? prisma.account.findUnique({ where: { id }, select })
        : null;
    },
    async adoptHistory(sessionId, accountId) {
      await prisma.assessmentHistory.updateMany({
        where: { sessionId },
        data: { sessionId: accountOwner(accountId) },
      });
    },
  };
}
