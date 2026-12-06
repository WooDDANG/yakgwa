import { createAssessmentSession } from "./assessment-session.js";
import { createApp } from "../app.js";
import { createHarnessCheck } from "../clients/maintenance-harness.js";
import type { ServerConfig } from "../config/env.js";
import {
  createMysqlRepository,
  type MysqlRepository,
} from "../repositories/mysql.js";
import { describeMedication } from "../services/medication-detail.js";
import { checkConnections } from "../services/connection-health.js";
import {
  pinPolicyRelease,
  type CheckPolicyRelease,
} from "../services/policy-release.js";

interface ComposeOptions {
  repository?: MysqlRepository;
}

export function composeApp(
  config: ServerConfig,
  {
    repository: mysql = createMysqlRepository(config.DATABASE_URL),
  }: ComposeOptions = {}
) {
  const expectedCommit = config.POLICY_COMMIT_SHA;
  const checkPolicyRelease: CheckPolicyRelease = pinPolicyRelease(async () => {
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
  });
  void checkPolicyRelease();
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
    checkPolicyRelease,
    listDestinations: async () => {
      const pinnedRelease = await checkPolicyRelease();
      return pinnedRelease.status === "ready"
        ? mysql.listDestinations(pinnedRelease.releaseId)
        : null;
    },
    loadAssessment: async (medicationId, destination) => {
      const pinnedRelease = await checkPolicyRelease();
      return pinnedRelease.status === "ready"
        ? mysql.loadAssessment(
            pinnedRelease.releaseId,
            medicationId,
            destination
          )
        : null;
    },
    loadMedicationDetail: async (medicationId) => {
      const pinnedRelease = await checkPolicyRelease();
      if (pinnedRelease.status !== "ready") return null;
      const detail = await mysql.loadMedicationDetail(
        pinnedRelease.releaseId,
        medicationId
      );
      if (detail === "medication_not_found") return detail;
      return describeMedication(detail.medication, detail.data, detail.rules);
    },
    searchMedications: async (query) => {
      const pinnedRelease = await checkPolicyRelease();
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
