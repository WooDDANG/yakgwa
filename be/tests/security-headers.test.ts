import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";

function createTestApp() {
  return createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
  });
}

test("API 응답에 기본 보안 헤더가 붙는다", async () => {
  const response = await request(createTestApp()).get("/health").expect(200);

  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(response.headers["strict-transport-security"]).toMatch(/max-age=\d+/);
  expect(response.headers["x-frame-options"]).toBe("SAMEORIGIN");
  expect(response.headers["content-security-policy"]).toContain(
    "script-src 'self'"
  );
  expect(response.headers).not.toHaveProperty("x-powered-by");
});

test("Swagger UI는 HTTP 배포에서도 자산을 불러오도록 완화된 CSP를 받는다", async () => {
  const app = createTestApp();
  const docs = await request(app).get("/api-docs/").expect(200);
  const policy = docs.headers["content-security-policy"];

  // 평문 HTTP 호스트에서 자산 요청을 HTTPS로 올리면 Swagger UI가 깨진다.
  expect(policy).not.toContain("upgrade-insecure-requests");
  expect(policy).toMatch(/img-src [^;]*https:/);
  expect(policy).toContain("script-src 'self'");
  expect(docs.headers["x-content-type-options"]).toBe("nosniff");

  const api = await request(app).get("/health").expect(200);
  expect(api.headers["content-security-policy"]).toContain(
    "upgrade-insecure-requests"
  );
});
