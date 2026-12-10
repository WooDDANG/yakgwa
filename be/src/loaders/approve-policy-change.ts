import { parseArgs } from "node:util";
import { applyPolicyChange } from "../repositories/policy-change.js";
import { mysqlUrl, withPrisma } from "../repositories/prisma.js";
import { planPolicyChange } from "./policy-change.js";

// 관리자 승인(#501). 관리자 인증이 따로 없어 서비스 DB 접속 권한을 가진 사람만 실행하는 CLI다.
// AI에는 DB 접속 정보를 주지 않는다. 환경 변수 파일은 읽지 않으므로 DATABASE_URL을 직접 export한다.
//   확인:  pnpm --dir be run policy:approve --run <실행 ID>
//   승인:  pnpm --dir be run policy:approve --run <실행 ID> --confirm <해시> --by <승인자 이름>
//   보정:  --run 대신 --correct <변경 ID(반영할 때 쓴 확인 해시)>로 같은 확인·승인을 거친다(#502).
const { values } = parseArgs({
  options: {
    run: { type: "string" },
    correct: { type: "string" },
    confirm: { type: "string" },
    by: { type: "string" },
  },
});
const { run: runId, correct: corrects, confirm, by } = values;
if (!runId === !corrects || (confirm !== undefined && !by?.trim())) {
  throw new Error(
    "사용법: policy:approve (--run <실행 ID> | --correct <변경 ID>) [--confirm <해시> --by <승인자>]"
  );
}
const databaseUrl = mysqlUrl.safeParse(process.env.DATABASE_URL);
if (!databaseUrl.success) {
  throw new Error("DATABASE_URL에 MySQL 연결 주소를 설정하세요.");
}
const result = await withPrisma(databaseUrl.data, (prisma) =>
  applyPolicyChange(prisma, {
    runId,
    corrects,
    confirm,
    approvedBy: by?.trim() ?? "",
    plan: planPolicyChange,
  })
);
console.info(JSON.stringify(result, null, 2));
console.info(
  result.status === "PREVIEW"
    ? `확인만 했습니다. 전후 값·근거·영향이 맞으면 --confirm ${result.confirm} --by <이름>으로 승인하세요.`
    : result.status === "APPLIED"
      ? "현재 정책에 반영했습니다. 다음 판정부터 적용됩니다."
      : "이미 반영한 변경입니다."
);
