import { parseArgs } from "node:util";
import { loadPolicyRelease } from "./policy-release/load-policy-release.js";
import { createPolicyReleaseStore } from "../repositories/policy-release.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";
import { readPolicyFilesAtCommit } from "./policy-release/policy-files.js";

// 사용:
//   초기 자료를 적재·활성화한다. 이미 적재한 이전 커밋을 다시 주면 그 정책 버전을 다시 활성화한다(롤백).
//     pnpm --filter @yakgwa/be db:load:policies --environment <이름> [--commit <커밋>]
//   승인된 수정안의 머지 커밋을 정책 버전으로 준비만 한다. 활성 전환은 반영 작업이 한다(ADR-0005).
//     pnpm --filter @yakgwa/be db:load:policies --proposal <수정안 버전 ID> --commit <머지 커밋>
const { values } = parseArgs({
  options: {
    commit: { type: "string", default: "HEAD" },
    environment: { type: "string" },
    proposal: { type: "string" },
  },
});
const { environment, proposal } = values;
if ((environment === undefined) === (proposal === undefined)) {
  throw new Error(
    "--environment(초기 자료 적재)와 --proposal(수정안 정책 버전 준비) 중 하나만 지정하세요."
  );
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
  const store = createPolicyReleaseStore(prisma);
  if (environment === undefined) {
    const release = await loadPolicyRelease(store, {
      commitSha,
      files,
      changeProposalVersionId: proposal!,
    });
    console.info(
      `POLICY_RELEASE_ID=${release.id}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
    );
    return;
  }
  const release = await loadPolicyRelease(store, {
    commitSha,
    files,
    environment,
  });
  console.info(
    `SERVICE_ENVIRONMENT=${environment}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
  );
});
