import {
  createCountriesRouter,
  type ListDestinations,
} from "./api/routes/countries.route.js";
import express from "express";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "./api/openapi.js";
import { createAssessmentsRouter } from "./api/routes/assessments.route.js";
import type { LoadAssessment } from "./services/assessment.js";
import {
  createHealthRouter,
  type CheckPolicyRelease,
} from "./api/routes/health.route.js";
import { createMedicationsRouter } from "./api/routes/medications.route.js";
import type { ConnectionHealth } from "./services/connection-health.js";
import type { LoadMedicationDetail } from "./services/medication-detail.js";
import type { SearchMedications } from "./services/medication-search.js";

interface AppDependencies {
  internalToken: string;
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
  listDestinations = async () => null,
  loadMedicationDetail = async () => null,
  searchMedications = async () => null,
  loadAssessment = async () => null,
  checkPolicyRelease = async () => ({ status: "not_configured" }),
}: AppDependencies) {
  const app = express();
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
  app.use(createAssessmentsRouter(loadAssessment));
  return app;
}
