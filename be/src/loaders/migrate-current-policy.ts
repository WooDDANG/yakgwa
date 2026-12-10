import { parseArgs } from "node:util";
import { migrateCurrentPolicy } from "../repositories/current-policy-migration.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";

// 일회성 이행(#497). 절차는 docs/architecture/current-policy-migration.md를 따른다.
// 환경 변수 파일은 읽지 않는다. DATABASE_URL을 직접 export한다.
//   확인:  pnpm --filter @yakgwa/be db:migrate:current-policy
//   적재:  pnpm --filter @yakgwa/be db:migrate:current-policy --release <정책 버전 ID> --apply
const { values } = parseArgs({
  options: {
    release: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
const databaseUrl = mysqlUrl.safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}
const plan = await withPrisma(databaseUrl.data, (prisma) =>
  prisma.$transaction(
    (db) =>
      migrateCurrentPolicy(db, {
        releaseId: values.release,
        apply: values.apply,
      }),
    { isolationLevel: "RepeatableRead", timeout: 120_000 }
  )
);
console.info(JSON.stringify(plan, null, 2));
console.info(
  values.apply
    ? "현재 정책에 적재했고 구/신 경로의 판정 입력이 같음을 확인했습니다."
    : `확인만 했습니다. 목록이 맞으면 --release ${plan.releaseId} --apply로 적재하세요.`
);
