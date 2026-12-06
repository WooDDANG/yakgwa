import express from "express";
import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { errorResponse } from "../src/middlewares/error-response.js";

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

test("판정 요청의 잘못된 압축 본문은 500이 아니라 원래 400 상태의 INVALID_REQUEST로 답한다", async () => {
  await request(createTestApp())
    .post("/api/assessments")
    .set("Content-Type", "application/json")
    .set("Content-Encoding", "gzip")
    .send("gzip이 아닌 본문")
    .expect("Content-Type", /json/)
    .expect(400, { code: "INVALID_REQUEST" });
});

// body-parser처럼 status를 붙인 오류를 던지는 경로에 오류 응답 미들웨어만 단다.
function appThrowing(error: unknown) {
  const app = express();
  app.get("/", () => {
    throw error;
  });
  app.use(errorResponse);
  return app;
}

test.each([
  [400, "request.aborted"],
  [400, "request.size.invalid"],
])(
  "body-parser가 정한 %i(%s) 클라이언트 오류는 그 상태 그대로 INVALID_REQUEST로 답한다",
  async (status, type) => {
    await request(appThrowing(Object.assign(new Error(type), { status, type })))
      .get("/")
      .expect("Content-Type", /json/)
      .expect(status, { code: "INVALID_REQUEST" });
  }
);

test.each([
  ["5xx 상태", { status: 503 }],
  ["문자열 상태", { status: "400" }],
  ["정수가 아닌 상태", { status: 400.5 }],
])(
  "%s처럼 4xx 정수가 아닌 status는 500 INTERNAL_ERROR로 답한다",
  async (_label, fields) => {
    await request(appThrowing(Object.assign(new Error("내부"), fields)))
      .get("/")
      .expect(500, { code: "INTERNAL_ERROR" });
  }
);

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
