import { z } from "zod";
import { withPrisma } from "../repositories/prisma.js";
import { seedDemoFixture } from "./demo-fixture.js";

const databaseUrl = z
  .url({ protocol: /^mysql$/, hostname: /^(?:127\.0\.0\.1|localhost)$/ })
  .safeParse(process.env.DATABASE_URL);
if (process.env.NODE_ENV === "production" || !databaseUrl.success) {
  throw new Error("가상 시드는 로컬 개발용 MySQL에서 실행하세요.");
}

const environment = "synthetic-demo";
await withPrisma(databaseUrl.data, async (prisma) => {
  const release = await seedDemoFixture(prisma, environment);
  console.info(
    `SERVICE_ENVIRONMENT=${environment}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
  );
});
