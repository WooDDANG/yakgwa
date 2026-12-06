import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { z } from "zod";
import { PrismaClient } from "../generated/prisma/client.js";
import { loadPolicyRelease } from "./policy-release/load-policy-release.js";
import { readPolicyFilesAtCommit } from "./policy-release/policy-files.js";

// 사용: pnpm --filter @yakgwa/be db:load:policies --environment <이름> [--commit <커밋>]
const { values } = parseArgs({
  options: {
    commit: { type: "string", default: "HEAD" },
    environment: { type: "string" },
  },
});
if (!values.environment) {
  throw new Error("--environment에 서비스 환경 이름을 지정하세요.");
}
const databaseUrl = z
  .url({ protocol: /^mysql$/ })
  .safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}

const repoRoot = (
  await promisify(execFile)("git", ["rev-parse", "--show-toplevel"])
).stdout.trim();
const { commitSha, files } = await readPolicyFilesAtCommit(
  repoRoot,
  values.commit
);
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(databaseUrl.data),
});
try {
  const release = await loadPolicyRelease(prisma, {
    commitSha,
    files,
    environment: values.environment,
  });
  console.info(
    `SERVICE_ENVIRONMENT=${values.environment}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
  );
} finally {
  await prisma.$disconnect();
}
