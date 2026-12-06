import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished } from "vitest";
import { readConfig } from "../../src/config/env.js";
import { composeApp } from "../../src/loaders/compose-app.js";

async function serverUrl(server: Server) {
  if (!server.listening) await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function closeServer(server: Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

const testToken = "test-token";

/** 가짜 하네스를 띄워 BE의 내부 연결 상태를 하네스가 있을 때와 없을 때 확인한다. */
export async function inspectConnections(databaseUrl: string) {
  const harness = createServer((request, response) => {
    const authorized = request.headers["x-internal-token"] === testToken;
    response
      .writeHead(authorized && request.url === "/health" ? 204 : 401)
      .end();
  }).listen(0, "127.0.0.1");
  onTestFinished(async () => {
    if (harness.listening) await closeServer(harness);
  });
  const harnessUrl = await serverUrl(harness);
  const { app, close } = composeApp(
    readConfig({
      DATABASE_URL: databaseUrl,
      AI_SERVICE_URL: harnessUrl,
      AI_INTERNAL_TOKEN: testToken,
    })
  );
  const backend = app.listen(0, "127.0.0.1");
  onTestFinished(async () => {
    await closeServer(backend);
    await close();
  });

  const url = `${await serverUrl(backend)}/internal/health`;
  const headers = { "x-internal-token": testToken };
  const response = await fetch(url, { headers });
  const connected = { status: response.status, body: await response.json() };

  await closeServer(harness);
  const offline = await fetch(url, { headers });
  return {
    connected,
    harnessOffline: { status: offline.status, body: await offline.json() },
  };
}
