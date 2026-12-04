import express from "express";
import { createAssessmentsRouter } from "./api/routes/assessments.route.js";
import type { LoadAssessment } from "./services/assessment.js";
import {
  createHealthRouter,
  type CheckPolicyRelease,
} from "./api/routes/health.route.js";
import { createMedicationsRouter } from "./api/routes/medications.route.js";
import type { ConnectionHealth } from "./services/connection-health.js";
import type { SearchMedications } from "./services/medication-search.js";

interface AppDependencies {
  internalToken: string;
  checkConnections: () => Promise<ConnectionHealth>;
  searchMedications?: SearchMedications;
  loadAssessment?: LoadAssessment;
  checkPolicyRelease?: CheckPolicyRelease;
}

export function createApp({
  internalToken,
  checkConnections,
  searchMedications = async () => null,
  loadAssessment = async () => null,
  checkPolicyRelease = async () => ({ status: "not_configured" }),
}: AppDependencies) {
  const app = express();
  app.use(
    createHealthRouter(internalToken, checkConnections, checkPolicyRelease)
  );
  app.use(createMedicationsRouter(searchMedications));
  app.use(createAssessmentsRouter(loadAssessment));
  return app;
}
