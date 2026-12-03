import type { RequestHandler } from "express";
import type { ConnectionHealth } from "../../services/connection-health.js";

export const health: RequestHandler = (_request, response) => {
  response.json({ status: "ok" });
};

export function internalHealth(
  checkConnections: () => Promise<ConnectionHealth>
): RequestHandler {
  return async (_request, response) => {
    const status = await checkConnections();
    const ready = status.mysql === "ok" && status.harness === "ok";
    response.status(ready ? 200 : 503).json(status);
  };
}
