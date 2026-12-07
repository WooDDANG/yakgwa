import { Router } from "express";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import type { CheckPolicyRelease } from "../../services/policy-release.js";
import type { ConnectionHealth } from "../../services/connection-health.js";

export function createHealthRouter(
  internalToken: string,
  checkConnections: () => Promise<ConnectionHealth>,
  checkPolicyRelease: CheckPolicyRelease
) {
  const router = Router();
  router.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  router.get(
    "/internal/health/policy-release",
    requireInternalToken(internalToken),
    async (_request, response) => {
      const release = await checkPolicyRelease();
      response.set("Cache-Control", "no-store");
      response.status(release.status === "ready" ? 200 : 503).json(release);
    }
  );
  router.get(
    "/internal/health",
    (_request, response, next) => {
      response.set("Cache-Control", "no-store");
      next();
    },
    requireInternalToken(internalToken),
    async (_request, response) => {
      const status = await checkConnections();
      const ready = status.mysql === "ok" && status.harness === "ok";
      response.status(ready ? 200 : 503).json(status);
    }
  );
  return router;
}
