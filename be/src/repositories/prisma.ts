import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { z } from "zod";
import { PrismaClient, type Prisma } from "../generated/prisma/client.js";
import { PrismaClient as DebugPrismaClient } from "../generated/prisma-debug/client.js";

/** Prisma MariaDB adapter에 넘길 MySQL 연결 주소 */
export const mysqlUrl = z.url({ protocol: /^mysql$/ });

/**
 * 서비스 DB Prisma Client를 만든다. 다 쓴 뒤 `$disconnect()`로 닫는다.
 * `log`를 넘기면 그 설정에 맞는 `$on` 이벤트 타입이 Client에 붙는다.
 */
export function createPrisma<const Log extends Prisma.LogDefinition[] = []>(
  databaseUrl: string,
  log?: Log
): PrismaClient<Prisma.GetEvents<Log>> {
  // 생성자는 제네릭 Log에서 이벤트 타입을 풀지 못해, 호출 지점에서 풀리는 반환 타입으로 맞춘다.
  return new PrismaClient({
    adapter: new PrismaMariaDb(databaseUrl),
    log,
  }) as PrismaClient<Prisma.GetEvents<Log>>;
}

/** 디버깅 DB Prisma Client를 만든다. 서비스 DB와 스키마가 달라 Client 타입이 다르다. */
export function createDebugPrisma(databaseUrl: string) {
  return new DebugPrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
}

/** 서비스 DB 연결을 열어 작업을 실행하고, 성공·실패와 관계없이 연결을 닫는다. */
export async function withPrisma<T>(
  databaseUrl: string,
  run: (prisma: PrismaClient) => Promise<T>
): Promise<T> {
  const prisma = createPrisma(databaseUrl);
  try {
    return await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
