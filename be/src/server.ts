import { readConfig } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { composeApp } from "./loaders/compose-app.js";

const config = readConfig(process.env);
const logger = createLogger(config.LOG_LEVEL);
const { app, close } = composeApp(config, { logger });
const server = app.listen(config.BE_PORT, () => {
  logger.info({ port: config.BE_PORT }, "BE 서버가 요청을 받습니다");
});

function shutdown() {
  server.close(() => {
    close().catch((error: unknown) => {
      logger.error({ err: error }, "MySQL 연결을 종료하지 못했습니다");
      process.exitCode = 1;
    });
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
