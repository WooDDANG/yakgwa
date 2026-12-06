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
  });
  void checkPolicyRelease();
  async function withReadyRelease<T>(load: (releaseId: string) => Promise<T>) {
    const release = await checkPolicyRelease();
    return release.status === "ready" ? load(release.releaseId) : null;
  }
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
    listDestinations: () => withReadyRelease(mysql.listDestinations),
    loadAssessment: (medicationId, destination) =>
      withReadyRelease((releaseId) =>
        mysql.loadAssessment(releaseId, medicationId, destination)
      ),
    loadMedicationDetail: (medicationId) =>
      withReadyRelease(async (releaseId) => {
        const detail = await mysql.loadMedicationDetail(
          releaseId,
          medicationId
        );
        if (detail === "medication_not_found") return detail;
        return describeMedication(detail.medication, detail.data, detail.rules);
      }),
    searchMedications: (query) =>
      withReadyRelease((releaseId) =>
        mysql.searchMedications(releaseId, query)
      ),
  });

  return {
    app,
    async close() {
      await Promise.all([mysql.close(), session.close()]);
    },
  };
}
