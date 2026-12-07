import {
  createCountriesRouter,
  type ListDestinations,
} from "./api/routes/countries.route.js";
import express, { type RequestHandler } from "express";
import {
  createAssessmentHistoryRouter,
  sessionStoreUnavailable,
} from "./api/routes/assessment-history.route.js";
import type { AssessmentHistory } from "./services/assessment-history.js";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./api/openapi.js";
import { createAssessmentsRouter } from "./api/routes/assessments.route.js";
import {
  createAssessment,
  type LoadAssessments,
} from "./services/assessment.js";
import { createHealthRouter } from "./api/routes/health.route.js";
import type {
  CheckPolicyRelease,
  LoadMedicationDetail,
  SearchMedications,
} from "./services/policy-release.js";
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
  assessmentHistory?: {
    useCase: AssessmentHistory;
    session: RequestHandler;
  };
  trustProxyHops?: number;
  checkConnections: () => Promise<ConnectionHealth>;
  listDestinations?: ListDestinations;
  loadMedicationDetail?: LoadMedicationDetail;
  searchMedications?: SearchMedications;
  loadAssessments?: LoadAssessments;
  checkPolicyRelease?: CheckPolicyRelease;
}

export function createApp({
  internalToken,
  checkConnections,
  assessmentHistory,
  trustProxyHops = 0,
  listDestinations = async () => null,
  loadMedicationDetail = async () => null,
  searchMedications = async () => null,
  loadAssessments = async () => null,
  checkPolicyRelease = async () => ({ status: "not_configured" }),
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
  app.use(
    createHealthRouter(internalToken, checkConnections, checkPolicyRelease)
  );
  app.use(createCountriesRouter(listDestinations));
  app.use(createMedicationsRouter(searchMedications, loadMedicationDetail));
  if (assessmentHistory) {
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
  }
  app.use(
    createAssessmentsRouter(
      createAssessment(loadAssessments, assessmentHistory?.useCase, logger)
    )
  );
  app.use(notFoundResponse);
  app.use(errorResponse);
  return app;
}
