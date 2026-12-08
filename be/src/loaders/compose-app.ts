import { createAssessmentSession } from "./assessment-session.js";
import { scheduleJudgementSessionCleanup } from "./judgement-session-cleanup.js";
import { createApp } from "../app.js";
import {
  createHarnessCheck,
  createHarnessRuns,
} from "../clients/maintenance-harness.js";
import type { ServerConfig } from "../config/env.js";
import { silentLogger, type Logger } from "../config/logger.js";
import { createDebugRepository } from "../repositories/debug.js";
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
  const catalog = createPolicyCatalog(
    mysql,
    config.SERVICE_ENVIRONMENT,
    config.POLICY_COMMIT_SHA,
    logger
  );
  void catalog.checkPolicyRelease();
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
    activeRelease: async () => {
      const release = await mysql.findActiveRelease(config.SERVICE_ENVIRONMENT);
      return (
        release && { id: release.id, policyCommitSha: release.policyCommitSha }
      );
    },
    logger,
  });
  const session = createAssessmentSession(config);
  const debug = config.DEBUG_DATABASE_URL
    ? createDebugRepository(config.DEBUG_DATABASE_URL)
    : undefined;
  const history = createAssessmentHistory(mysql.history, debug, logger);
  const stopSessionCleanup = scheduleJudgementSessionCleanup(
    mysql.judgementSessions,
    logger
  );
  const app = createApp({
    assessmentHistory: {
      useCase: history,
      session: session.middleware,
    },
    trustProxyHops: config.TRUST_PROXY_HOPS,
    logger,
    internalToken: config.AI_INTERNAL_TOKEN,
    checkConnections: () => checkConnections(mysql.check, checkHarness),
    catalog,
    maintenanceRuns,
    maintenanceRunViews: createMaintenanceRunViews(
      mysql.maintenanceRunViews,
      harness.snapshot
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
        mysql.close(),
        session.close(),
        history.drainDebugWrites().then(() => debug?.close()),
      ]);
    },
  };
}
