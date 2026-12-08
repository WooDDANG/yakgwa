import { z } from "zod";
import { withPrisma } from "../repositories/prisma.js";
import { seedDemoRuns } from "./demo-run-fixture.js";

const databaseUrl = z
  .url({ protocol: /^mysql$/, hostname: /^(?:127\.0\.0\.1|localhost)$/ })
  .safeParse(process.env.DATABASE_URL);
if (process.env.NODE_ENV === "production" || !databaseUrl.success) {
  throw new Error(
    "가상 유지보수 실행 시드는 로컬 개발용 MySQL에서 실행하세요."
  );
}

const created = await withPrisma(databaseUrl.data, seedDemoRuns);
console.info(
  created.length > 0
    ? `가상 유지보수 실행 ${created.length}건을 넣었습니다: ${created.join(", ")}`
    : "가상 유지보수 실행이 이미 있어 아무것도 바꾸지 않았습니다."
);
