import { Router } from "express";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import type { ConnectionHealth } from "../../services/connection-health.js";
import { health, internalHealth } from "../controllers/health.controller.js";

export function createHealthRouter(
  internalToken: string,
  checkConnections: () => Promise<ConnectionHealth>
) {
  const router = Router();
  router.get("/health", health);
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
