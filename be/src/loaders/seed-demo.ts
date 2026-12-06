import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { z } from "zod";
import { PrismaClient } from "../generated/prisma/client.js";
import { seedDemoFixture } from "./demo-fixture.js";

const databaseUrl = z
  .url({ protocol: /^mysql$/, hostname: /^(?:127\.0\.0\.1|localhost)$/ })
  .safeParse(process.env.DATABASE_URL);
if (process.env.NODE_ENV === "production" || !databaseUrl.success) {
  throw new Error("가상 시드는 로컬 개발용 MySQL에서 실행하세요.");
}

const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(databaseUrl.data),
});
const environment = "synthetic-demo";
try {
  const release = await seedDemoFixture(prisma, environment);
  console.info(
    `SERVICE_ENVIRONMENT=${environment}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
  );
} finally {
  await prisma.$disconnect();
}
