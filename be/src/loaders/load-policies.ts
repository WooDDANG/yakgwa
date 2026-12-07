import { parseArgs } from "node:util";
import { loadPolicyRelease } from "./policy-release/load-policy-release.js";
import { createPolicyReleaseStore } from "../repositories/policy-release.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";
import { readPolicyFilesAtCommit } from "./policy-release/policy-files.js";

// 사용: pnpm --filter @yakgwa/be db:load:policies --environment <이름> [--commit <커밋>]
const { values } = parseArgs({
  options: {
    commit: { type: "string", default: "HEAD" },
    environment: { type: "string" },
  },
});
const { environment } = values;
if (!environment) {
  throw new Error("--environment에 서비스 환경 이름을 지정하세요.");
}
const databaseUrl = mysqlUrl.safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}

const { commitSha, files } = await readPolicyFilesAtCommit(
  process.cwd(),
  values.commit
);
await withPrisma(databaseUrl.data, async (prisma) => {
  const release = await loadPolicyRelease(createPolicyReleaseStore(prisma), {
    commitSha,
    files,
    environment,
  });
  console.info(
    `SERVICE_ENVIRONMENT=${environment}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
  );
});
