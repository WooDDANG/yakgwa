import express from "express";
import { createHealthRouter } from "./api/routes/health.route.js";
import type { ConnectionHealth } from "./services/connection-health.js";

interface AppDependencies {
  internalToken: string;
  checkConnections: () => Promise<ConnectionHealth>;
}

export function createApp({
  internalToken,
  checkConnections,
}: AppDependencies) {
  const app = express();
  app.use(createHealthRouter(internalToken, checkConnections));
  return app;
}
