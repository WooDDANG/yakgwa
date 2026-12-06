import { Router } from "express";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import type { ConnectionHealth } from "../../services/connection-health.js";
import { health, internalHealth } from "../controllers/health.controller.js";

export type CheckPolicyRelease = () => Promise<
  | { status: "ready"; releaseId: string; policyCommitSha: string }
  | { status: "not_configured" | "mismatch" | "unavailable" }
>;

export function createHealthRouter(
  internalToken: string,
  checkConnections: () => Promise<ConnectionHealth>,
  checkPolicyRelease: CheckPolicyRelease
) {
  const router = Router();
  router.get("/health", health);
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
    internalHealth(checkConnections)
  );
  return router;
}
