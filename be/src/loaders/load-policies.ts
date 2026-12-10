import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { seedCurrentPolicy } from "../repositories/current-policy-migration.js";
import { storePolicyRelease } from "../repositories/policy-release.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";
import {
  parsePolicyFiles,
  readPolicyFilesAtCommit,
} from "./policy-release/policy-files.js";
import {
  fileTextFromDirectory,
  snapshotTextFromDirectory,
} from "./policy-release/snapshot-text.js";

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
// 근거 인용문은 변경 점검기가 저장한 원문 스냅샷(data/snapshots/, Git 밖)에 실제로 있어야 적재한다(#450).
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const policy = parsePolicyFiles(files, {
  fileText: process.env.YAKGWA_SOURCE_DOCS_DIR
    ? fileTextFromDirectory(process.env.YAKGWA_SOURCE_DOCS_DIR)
    : undefined,
  onWarning: (message) => console.warn(`경고: ${message}`),
  snapshotText: snapshotTextFromDirectory(
    resolve(repoRoot, process.env.YAKGWA_SNAPSHOT_DIR || "data/snapshots")
  ),
});
await withPrisma(databaseUrl.data, async (prisma) => {
  if (environment === undefined) {
    const release = await storePolicyRelease(prisma, {
      commitSha,
      policy,
      changeProposalVersionId: proposal!,
    });
    console.info(
      `POLICY_RELEASE_ID=${release.id}\nPOLICY_COMMIT_SHA=${release.policyCommitSha}`
    );
    return;
  }
  const release = await storePolicyRelease(prisma, {
    commitSha,
    policy,
    environment,
  });
  console.info(
    `정책 버전 ${release.id}(커밋 ${release.policyCommitSha})을 적재하고 ${environment}에서 활성화했습니다`
  );
  console.info(
    (await seedCurrentPolicy(prisma, release.id))
      ? "비어 있던 현재 정책을 이 정책 버전으로 채웠습니다. 판정이 바로 이 정책을 읽습니다."
      : "현재 정책이 이미 있거나 더 최근 정책 버전이 있어 바꾸지 않았습니다. 판정에는 이 정책 버전이 반영되지 않습니다."
  );
});
