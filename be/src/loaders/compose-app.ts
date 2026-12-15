import { createAccounts } from "../services/account.js";
import { createAssessmentSession } from "./assessment-session.js";
import { scheduleJudgementSessionCleanup } from "./judgement-session-cleanup.js";
import { createApp } from "../app.js";
import { createPhotoReader } from "../clients/medication-photo-reader.js";
import { createSearchByPhoto } from "../services/medication-photo.js";
import {
  createHarnessCheck,
  createHarnessRuns,
} from "../clients/maintenance-harness.js";
import type { ServerConfig } from "../config/env.js";
import { silentLogger, type Logger } from "../config/logger.js";
import {
  createMysqlRepository,
  type MysqlRepository,
} from "../repositories/mysql.js";
import { createAssessment } from "../services/assessment.js";
import { createAssessmentHistory } from "../services/assessment-history.js";
import { checkConnections } from "../services/connection-health.js";
import { createMaintenanceRuns } from "../services/maintenance-run.js";
import { createMaintenanceRunViews } from "../services/maintenance-run-view.js";
import { createPolicyCatalog } from "../services/policy-catalog.js";

interface ComposeOptions {
  repository?: MysqlRepository;
  /** 운영 로거. 주지 않으면(테스트) 로그를 남기지 않는다. */
  logger?: Logger;
}

export function composeApp(
  config: ServerConfig,
  {
    logger = silentLogger,
    repository: mysql = createMysqlRepository(config.DATABASE_URL, logger),
  }: ComposeOptions = {}
) {
  const catalog = createPolicyCatalog(mysql, logger);
  const checkHarness = createHarnessCheck(
    config.AI_SERVICE_URL,
    config.AI_INTERNAL_TOKEN
  );
  const harness = createHarnessRuns(
    config.AI_SERVICE_URL,
    config.AI_INTERNAL_TOKEN
  );
  const maintenanceRuns = createMaintenanceRuns({
    repository: mysql.operations,
    harness,
    latestRelease: () => mysql.findLatestRelease(),
    logger,
    snapshotStore: mysql.snapshots,
  });
  const session = createAssessmentSession(config);
  const history = createAssessmentHistory(mysql.history, mysql.debug, logger);
  const stopSessionCleanup = scheduleJudgementSessionCleanup(
    mysql.judgementSessions,
    logger
  );
  const app = createApp({
    accounts: createAccounts(mysql.accounts),
    assessmentHistory: {
      useCase: history,
      session: session.middleware,
    },
    trustProxyHops: config.TRUST_PROXY_HOPS,
    logger,
    internalToken: config.AI_INTERNAL_TOKEN,
    checkConnections: () => checkConnections(mysql.check, checkHarness),
    catalog,
    searchByPhoto: createSearchByPhoto(
      createPhotoReader(config.AI_SERVICE_URL, config.AI_INTERNAL_TOKEN),
      catalog
    ),
    maintenanceRuns,
    maintenanceRunViews: createMaintenanceRunViews(
      mysql.maintenanceRunViews,
      harness.snapshot,
      mysql.snapshots
    ),
    assess: createAssessment({
      catalog,
      history,
      sessions: mysql.judgementSessions,
      logger,
    }),
  });

  return {
    app,
    async close() {
      // 진행 중인 판정 세션 정리가 끝난 뒤 DB 연결을 닫는다.
      await stopSessionCleanup();
      await Promise.all([
        history.drainDebugWrites().then(() => mysql.close()),
        session.close(),
      ]);
    },
  };
}
