import {
  createCountriesRouter,
  type ListDestinations,
} from "./api/routes/countries.route.js";
import express, { type RequestHandler } from "express";
import {
  createAssessmentHistoryRouter,
  historyError,
} from "./api/routes/assessment-history.route.js";
import type { AssessmentHistory } from "./services/assessment-history.js";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./api/openapi.js";
import { createAssessmentsRouter } from "./api/routes/assessments.route.js";
import type { LoadAssessment } from "./services/assessment.js";
import { createHealthRouter } from "./api/routes/health.route.js";
import type { CheckPolicyRelease } from "./services/policy-release.js";
import { createMedicationsRouter } from "./api/routes/medications.route.js";
import type { ConnectionHealth } from "./services/connection-health.js";
import type { LoadMedicationDetail } from "./services/medication-detail.js";
import type { SearchMedications } from "./services/medication-search.js";

interface AppDependencies {
  internalToken: string;
  assessmentHistory?: {
    repository: AssessmentHistory;
    session: RequestHandler;
  };
  trustProxyHops?: number;
  checkConnections: () => Promise<ConnectionHealth>;
  listDestinations?: ListDestinations;
  loadMedicationDetail?: LoadMedicationDetail;
  searchMedications?: SearchMedications;
  loadAssessment?: LoadAssessment;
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
  loadAssessment = async () => null,
  checkPolicyRelease = async () => ({ status: "not_configured" }),
}: AppDependencies) {
  const app = express();
  app.set("trust proxy", trustProxyHops);
  app.get("/openapi.json", (_request, response) => {
    response.json(openApiDocument);
  });
  app.use(
    "/api-docs",
    swaggerUi.serve,
    swaggerUi.setup(null, {
      swaggerOptions: { url: "/openapi.json", validatorUrl: null },
    })
  );
  app.use(
    createHealthRouter(internalToken, checkConnections, checkPolicyRelease)
  );
  app.use(createCountriesRouter(listDestinations));
  app.use(createMedicationsRouter(searchMedications, loadMedicationDetail));
  if (assessmentHistory) {
    app.use("/api/assessments", assessmentHistory.session, historyError);
    app.use(
      "/api/assessments/history",
      createAssessmentHistoryRouter(assessmentHistory.repository)
    );
  }
  app.use(
    createAssessmentsRouter(loadAssessment, assessmentHistory?.repository)
  );
  return app;
}
