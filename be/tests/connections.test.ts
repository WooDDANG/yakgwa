import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { readConfig } from "../src/config/env.js";
import { composeApp } from "../src/loaders/compose-app.js";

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

async function inspectConnections(databaseUrl: string) {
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

test("MySQL에 연결할 수 없어도 하네스의 연결 상태를 확인한다", async () => {
  const result = await inspectConnections(
    "mysql://yakgwa@127.0.0.1:1/yakgwa?acquireTimeout=250&connectTimeout=250"
  );
  expect(result.connected).toEqual({
    status: 503,
    body: { mysql: "unavailable", harness: "ok" },
  });
  expect(result.harnessOffline).toEqual({
    status: 503,
    body: { mysql: "unavailable", harness: "unavailable" },
  });
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "실제 MySQL과 하네스 연결을 확인하고, 하네스가 중단되면 503을 반환한다",
  async () => {
    const result = await inspectConnections(process.env.TEST_DATABASE_URL!);
    expect(result.connected).toEqual({
      status: 200,
      body: { mysql: "ok", harness: "ok" },
    });
    expect(result.harnessOffline).toEqual({
      status: 503,
      body: { mysql: "ok", harness: "unavailable" },
    });
  }
);
