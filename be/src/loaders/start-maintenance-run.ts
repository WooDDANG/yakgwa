import { createHarnessRuns } from "../clients/maintenance-harness.js";
import { readConfig } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { createMysqlRepository } from "../repositories/mysql.js";
import { createMaintenanceRuns } from "../services/maintenance-run.js";

// 로컬에서 공식 출처 점검 실행을 한 건 시작한다. 운영 경로(관리자)가 아직 없어서, BE가 실행 기록을 먼저
// 만들고 AI에 시작을 요청하는 서비스(`maintenanceRuns.start`)를 그대로 부른다. 출처 ID를 인자로 주면
// 그 출처만 점검한다(모르는 ID는 AI가 거절한다). 실행이 끝나면 AI의 알림을 받은 BE가 결과를 저장한다.
const config = readConfig(process.env);
const logger = createLogger(config.LOG_LEVEL);
const mysql = createMysqlRepository(config.DATABASE_URL, logger);
const runs = createMaintenanceRuns({
  repository: mysql.operations,
  harness: createHarnessRuns(config.AI_SERVICE_URL, config.AI_INTERNAL_TOKEN),
  activeRelease: async () => {
    const release = await mysql.findActiveRelease(config.SERVICE_ENVIRONMENT);
    return (
      release && { id: release.id, policyCommitSha: release.policyCommitSha }
    );
  },
  logger,
});

try {
  const sourceIds = process.argv.slice(2);
  const result = await runs.start({
    input: {
      kind: "official_sources",
      ...(sourceIds.length > 0 && { sourceIds }),
    },
  });
  if (result.ok) {
    console.info(`유지보수 실행을 시작했습니다: ${result.value.id}`);
  } else {
    console.error(`시작하지 못했습니다: ${result.failure}`);
    process.exitCode = 1;
  }
} finally {
  await mysql.close();
}
