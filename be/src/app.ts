import { createCountriesRouter } from "./api/routes/countries.route.js";
import { createSourcesRouter } from "./api/routes/sources.route.js";
import express, { type RequestHandler } from "express";
import {
  createAssessmentHistoryRouter,
  sessionStoreUnavailable,
} from "./api/routes/assessment-history.route.js";
import type { AssessmentHistory } from "./services/assessment-history.js";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./api/openapi.js";
import { createAuthRouter } from "./api/routes/auth.route.js";
import type { Accounts } from "./services/account.js";
import { createAssessmentsRouter } from "./api/routes/assessments.route.js";
import type { Assess } from "./services/assessment.js";
import { createMaintenanceNotificationRouter } from "./api/routes/maintenance-notification.route.js";
import type { MaintenanceRuns } from "./services/maintenance-run.js";
import { createMaintenanceRunViewRouter } from "./api/routes/maintenance-run-view.route.js";
import type { MaintenanceRunViews } from "./services/maintenance-run-view.js";
import { createHealthRouter } from "./api/routes/health.route.js";
import type { SearchByPhoto } from "./services/medication-photo.js";
import type { PolicyCatalog } from "./services/policy-catalog.js";
import { createMedicationsRouter } from "./api/routes/medications.route.js";
import type { ConnectionHealth } from "./services/connection-health.js";
import { noStore } from "./middlewares/no-store.js";
import { silentLogger, type Logger } from "./config/logger.js";
import { requestLog, resumeRequestContext } from "./middlewares/request-log.js";
import {
  errorResponse,
  notFoundResponse,
} from "./middlewares/error-response.js";

interface AppDependencies {
  internalToken: string;
  /** 요청·오류 로그를 남길 로거. 주지 않으면 아무것도 남기지 않는다. */
  logger?: Logger;
  /** 조회 기록 Service와, 조회 기록을 묶을 세션을 붙이는 미들웨어 */
  assessmentHistory: {
    useCase: AssessmentHistory;
    session: RequestHandler;
  };
  /** 가입·로그인·프로필 Service. 세션 미들웨어를 조회 기록과 함께 쓴다. */
  accounts: Accounts;
  /** 활성 정책 버전에 묶인 조회 */
  catalog: PolicyCatalog;
  /** 약 사진으로 품목을 찾는 Service */
  searchByPhoto: SearchByPhoto;
  /** 반입 판정 Service. 조립은 앱 조립 코드가 한다. */
  assess: Assess;
  /** 유지보수 실행 Service. AI의 상태 알림 경로가 쓴다. */
  maintenanceRuns: Pick<MaintenanceRuns, "sync">;
  /** 인증 없이 읽는 유지보수 실행 목록·상세(시연 화면용) */
  maintenanceRunViews: MaintenanceRunViews;
  trustProxyHops?: number;
  checkConnections: () => Promise<ConnectionHealth>;
}

export function createApp({
  internalToken,
  checkConnections,
  assessmentHistory,
  accounts,
  catalog,
  searchByPhoto,
  assess,
  maintenanceRuns,
  maintenanceRunViews,
  trustProxyHops = 0,
  logger = silentLogger,
}: AppDependencies) {
  const app = express();
  app.set("trust proxy", trustProxyHops);
  app.use(requestLog(logger));
  app.use(helmet());
  app.get("/openapi.json", (_request, response) => {
    response.json(openApiDocument);
  });
  app.use(
    "/api-docs",
    // 평문 HTTP 배포에서도 Swagger UI 자산이 열리도록 HTTPS 강제 업그레이드를 빼고,
    // 문서 설명에 들어간 외부 HTTPS 이미지를 허용한다. 스크립트는 계속 같은 출처만 쓴다.
    helmet.contentSecurityPolicy({
      directives: {
        imgSrc: ["'self'", "data:", "https:"],
        upgradeInsecureRequests: null,
      },
    }),
    swaggerUi.serve,
    swaggerUi.setup(null, {
      swaggerOptions: { url: "/openapi.json", validatorUrl: null },
    })
  );
  app.use(["/api", "/internal"], noStore);
  app.use(createHealthRouter(internalToken, checkConnections, catalog));
  app.use(createMaintenanceNotificationRouter(internalToken, maintenanceRuns));
  app.use(createMaintenanceRunViewRouter(maintenanceRunViews));
  app.use(createCountriesRouter(catalog));
  app.use(createSourcesRouter(catalog));
  app.use(createMedicationsRouter(catalog, searchByPhoto));
  app.use("/api/auth", assessmentHistory.session, createAuthRouter(accounts));
  app.use(
    "/api/assessments",
    assessmentHistory.session,
    resumeRequestContext,
    sessionStoreUnavailable
  );
  app.use(
    "/api/assessments/history",
    createAssessmentHistoryRouter(assessmentHistory.useCase)
  );
  app.use(createAssessmentsRouter(assess));
  app.use(notFoundResponse);
  app.use(errorResponse);
  return app;
}
