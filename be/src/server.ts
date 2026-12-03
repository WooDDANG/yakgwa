import { readConfig } from "./config/env.js";
import { loadServer } from "./loaders/server.js";

const config = readConfig(process.env);
const { app, close } = loadServer(config);
const server = app.listen(config.BE_PORT, () => {
  console.info(`BE 서버가 포트 ${config.BE_PORT}에서 요청을 받습니다`);
});

function shutdown() {
  server.close(() => {
    close().catch(() => {
      console.error("MySQL 연결을 종료하지 못했습니다");
      process.exitCode = 1;
    });
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
