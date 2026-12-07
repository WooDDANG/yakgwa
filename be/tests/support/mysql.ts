import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { withPrisma } from "../../src/repositories/prisma.js";

/** 테스트 서비스 DB 연결을 열어 실행하고, 실패해도 연결을 닫는다. */
export function withTestPrisma<T>(run: (prisma: PrismaClient) => Promise<T>) {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("TEST_DATABASE_URL을 설정하세요.");
  return withPrisma(databaseUrl, run);
}
