import { createApp } from "../api/app.js";
import { createHarnessCheck } from "../clients/maintenance-harness.js";
import type { ServerConfig } from "../config/env.js";
import { createMysqlRepository } from "../repositories/mysql.js";
import { checkConnections } from "../services/connection-health.js";

export function loadServer(config: ServerConfig) {
  const mysql = createMysqlRepository(config.DATABASE_URL);
  const checkHarness = createHarnessCheck(
    config.AI_SERVICE_URL,
    config.AI_INTERNAL_TOKEN
  );
  const app = createApp({
    internalToken: config.AI_INTERNAL_TOKEN,
    checkConnections: () => checkConnections(mysql.check, checkHarness),
  });

  return { app, close: mysql.close };
}
