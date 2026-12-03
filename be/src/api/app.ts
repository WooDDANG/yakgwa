import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import type { ConnectionHealth } from "../services/connection-health.js";

interface AppDependencies {
  internalToken: string;
  checkConnections: () => Promise<ConnectionHealth>;
}

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

export function createApp(dependencies: AppDependencies) {
  const app = express();
  const expectedToken = digest(dependencies.internalToken);

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.get("/internal/health", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const token = request.get("x-internal-token");
    if (!token || !timingSafeEqual(digest(token), expectedToken)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }

    const health = await dependencies.checkConnections();
    const ready = health.mysql === "ok" && health.harness === "ok";
    response.status(ready ? 200 : 503).json(health);
  });

  return app;
}
