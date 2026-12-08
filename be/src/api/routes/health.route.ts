import { Router } from "express";
import type { HealthResponse } from "../../dto/health.dto.js";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import {
  isReady,
  type ConnectionHealth,
} from "../../services/connection-health.js";
import type { PolicyCatalog } from "../../services/policy-catalog.js";

export function createHealthRouter(
  internalToken: string,
  checkConnections: () => Promise<ConnectionHealth>,
  catalog: Pick<PolicyCatalog, "checkPolicyRelease">
) {
  const router = Router();
  router.get("/health", (_request, response) => {
    response.json({ status: "ok" } satisfies HealthResponse);
  });
  // /internal 아래 응답의 Cache-Control: no-store는 앱에서 한 번에 붙인다.
  router.get(
    "/internal/health/policy-release",
    requireInternalToken(internalToken),
    async (_request, response) => {
      const release = await catalog.checkPolicyRelease();
      response.status(release.status === "ready" ? 200 : 503).json(release);
    }
  );
  router.get(
    "/internal/health",
    requireInternalToken(internalToken),
    async (_request, response) => {
      const status = await checkConnections();
      response.status(isReady(status) ? 200 : 503).json(status);
    }
  );
  return router;
}
