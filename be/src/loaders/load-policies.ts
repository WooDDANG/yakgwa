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
import { loadPillImagesFromFile } from "./pill-images.js";

// 정책 원본을 정책 버전으로 적재하고, 현재 정책이 비어 있으면 채운다.
//   pnpm --filter @yakgwa/be db:load:policies [--commit <커밋>]
const { values } = parseArgs({
  options: { commit: { type: "string", default: "HEAD" } },
});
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
const pillImages = await loadPillImagesFromFile();
for (const medication of policy.medications) {
  if (!medication.imageUrl) {
    medication.imageUrl = pillImages.get(medication.itemCode) ?? null;
  }
}
await withPrisma(databaseUrl.data, async (prisma) => {
  const release = await storePolicyRelease(prisma, { commitSha, policy });
  console.info(
    `정책 버전 ${release.id}(커밋 ${release.policyCommitSha})을 적재했습니다`
  );
  console.info(
    (await seedCurrentPolicy(prisma, release.id))
      ? "비어 있던 현재 정책을 이 정책 버전으로 채웠습니다. 판정이 바로 이 정책을 읽습니다."
      : "현재 정책이 이미 있거나 더 최근 정책 버전이 있어 바꾸지 않았습니다. 판정에는 이 정책 버전이 반영되지 않습니다."
  );
});
