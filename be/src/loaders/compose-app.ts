import { createAssessmentSession } from "./assessment-session.js";
import { createApp } from "../app.js";
import type { CheckPolicyRelease } from "../api/routes/health.route.js";
import { createHarnessCheck } from "../clients/maintenance-harness.js";
import type { ServerConfig } from "../config/env.js";
import { createMysqlRepository } from "../repositories/mysql.js";
import { describeMedication } from "../services/medication-detail.js";
import { checkConnections } from "../services/connection-health.js";

export function composeApp(config: ServerConfig) {
  const mysql = createMysqlRepository(config.DATABASE_URL);
  const expectedCommit = config.POLICY_COMMIT_SHA;
  const checkPolicyRelease: CheckPolicyRelease = async () => {
    if (!expectedCommit) return { status: "not_configured" };
    try {
      const release = await mysql.findActiveRelease(
        config.SERVICE_ENVIRONMENT,
        expectedCommit
      );
      return release
        ? {
            status: "ready",
            releaseId: release.id,
            policyCommitSha: release.policyCommitSha,
          }
        : { status: "mismatch" };
    } catch {
      return { status: "unavailable" };
    }
  };
  const release = checkPolicyRelease();
  const checkHarness = createHarnessCheck(
    config.AI_SERVICE_URL,
    config.AI_INTERNAL_TOKEN
  );
  const session = createAssessmentSession(config);
  const app = createApp({
    assessmentHistory: {
      repository: mysql.history,
      session: session.middleware,
    },
    trustProxyHops: config.TRUST_PROXY_HOPS,
    internalToken: config.AI_INTERNAL_TOKEN,
    checkConnections: () => checkConnections(mysql.check, checkHarness),
    checkPolicyRelease: () => release,
    listDestinations: async () => {
      const pinnedRelease = await release;
      return pinnedRelease.status === "ready"
        ? mysql.listDestinations(pinnedRelease.releaseId)
        : null;
    },
    loadAssessment: async (medicationId, destination) => {
      const pinnedRelease = await release;
      return pinnedRelease.status === "ready"
        ? mysql.loadAssessment(
            pinnedRelease.releaseId,
            medicationId,
            destination
          )
        : null;
    },
    loadMedicationDetail: async (medicationId) => {
      const pinnedRelease = await release;
      if (pinnedRelease.status !== "ready") return null;
      const detail = await mysql.loadMedicationDetail(
        pinnedRelease.releaseId,
        medicationId
      );
      if (detail === "medication_not_found") return detail;
      return describeMedication(detail.medication, detail.data, detail.rules);
    },
    searchMedications: async (query) => {
      const pinnedRelease = await release;
      return pinnedRelease.status === "ready"
        ? mysql.searchMedications(pinnedRelease.releaseId, query)
        : null;
    },
  });

  return {
    app,
    async close() {
      await Promise.all([mysql.close(), session.close()]);
    },
  };
}
