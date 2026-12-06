import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";

function createTestApp(
  overrides: Partial<Parameters<typeof createApp>[0]> = {}
) {
  return createApp({
    internalToken: "test-token",
    checkConnections: async () => ({ mysql: "ok", harness: "ok" }),
    ...overrides,
  });
}

test("정의되지 않은 경로는 404 NOT_FOUND JSON으로 답한다", async () => {
  await request(createTestApp())
    .get("/api/unknown")
    .expect("Content-Type", /json/)
    .expect(404, { code: "NOT_FOUND" });
});

test("판정 요청 본문이 16 KB를 넘으면 413 PAYLOAD_TOO_LARGE로 답한다", async () => {
  await request(createTestApp())
    .post("/api/assessments")
    .send({ destination: "JP", medications: " ".repeat(16 * 1024) })
    .expect("Content-Type", /json/)
    .expect(413, { code: "PAYLOAD_TOO_LARGE" });
});

test("판정 요청의 지원하지 않는 문자셋과 인코딩은 415 UNSUPPORTED_MEDIA_TYPE으로 답한다", async () => {
  const app = createTestApp();
  await request(app)
    .post("/api/assessments")
    .set("Content-Type", "application/json; charset=latin1")
    .send('{"destination":"JP"}')
    .expect("Content-Type", /json/)
    .expect(415, { code: "UNSUPPORTED_MEDIA_TYPE" });
  await request(app)
    .post("/api/assessments")
    .set("Content-Type", "application/json")
    .set("Content-Encoding", "compress")
    .send('{"destination":"JP"}')
    .expect("Content-Type", /json/)
    .expect(415, { code: "UNSUPPORTED_MEDIA_TYPE" });
});

test("판정 본문 JSON 파싱 오류는 기존 400 INVALID_ASSESSMENT_REQUEST로 답한다", async () => {
  await request(createTestApp())
    .post("/api/assessments")
    .set("Content-Type", "application/json")
    .send("{")
    .expect(400, { code: "INVALID_ASSESSMENT_REQUEST" });
});

test("처리되지 않은 오류는 스택과 메시지 없이 500 INTERNAL_ERROR로 답한다", async () => {
  const response = await request(
    createTestApp({
      checkPolicyRelease: async () => {
        throw new Error("내부 비밀 메시지");
      },
    })
  )
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect("Content-Type", /json/)
    .expect(500, { code: "INTERNAL_ERROR" });

  expect(response.text).not.toContain("내부 비밀 메시지");
  expect(response.text).not.toContain("at ");
});

test.each(["/internal/health", "/internal/health/policy-release"])(
  "%s 내부 API 인증 실패는 no-store 401 UNAUTHORIZED로 답한다",
  async (path) => {
    const app = createTestApp();
    for (const token of [undefined, "wrong"]) {
      const pending = request(app).get(path);
      if (token) pending.set("x-internal-token", token);
      const response = await pending.expect(401, { code: "UNAUTHORIZED" });
      expect(response.headers["cache-control"]).toBe("no-store");
    }
  }
);
