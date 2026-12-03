import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";

test("공개 헬스체크는 Express 기동 상태를 반환한다", async () => {
  const server = createApp({
    internalToken: "test-token",
    checkConnections: async () => {
      throw new Error("공개 헬스체크에서 의존 서비스에 접근했다");
    },
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  } finally {
    server.close();
  }
});

test("내부 점검은 토큰을 확인하고 의존 서비스 상태를 각각 표시한다", async () => {
  const server = createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "unavailable" }),
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/internal/health`;
    const unauthorized = await fetch(url);
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("cache-control")).toBe("no-store");
    expect(
      (await fetch(url, { headers: { "x-internal-token": "wrong" } })).status
    ).toBe(401);
    const response = await fetch(url, {
      headers: { "x-internal-token": "test-token" },
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      mysql: "ok",
      harness: "unavailable",
    });
  } finally {
    server.close();
  }
});
