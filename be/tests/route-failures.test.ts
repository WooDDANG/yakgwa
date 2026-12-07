import type { RequestHandler } from "express";
import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import {
  createAssessmentHistory,
  type AssessmentHistoryRepository,
} from "../src/services/assessment-history.js";

const base = {
  internalToken: "test-token",
  checkConnections: async () => ({
    mysql: "ok" as const,
    harness: "ok" as const,
  }),
};

const medicationId = "11111111-1111-4111-8111-111111111111";

function throwing(): never {
  throw new Error("내부 비밀 메시지");
}

test.each([
  ["/api/countries", { listDestinations: async () => throwing() }],
  ["/api/medications?q=test", { searchMedications: async () => throwing() }],
  [
    `/api/medications/${medicationId}`,
    { loadMedicationDetail: async () => throwing() },
  ],
])(
  "%s 조회 중 예상하지 못한 오류는 정책 버전 장애로 감추지 않고 500 INTERNAL_ERROR로 답한다",
  async (path, dependencies) => {
    const response = await request(createApp({ ...base, ...dependencies }))
      .get(path)
      .expect("Cache-Control", "no-store")
      .expect(500, { code: "INTERNAL_ERROR" });

    expect(response.text).not.toContain("내부 비밀 메시지");
  }
);

// 세션 저장소 없이 조회 기록 경로를 조립하는 테스트용 세션.
const fakeSession: RequestHandler = (request, _response, next) => {
  Object.assign(request, { sessionID: "session-1", session: {} });
  next();
};

function historyApp(
  repository: Partial<AssessmentHistoryRepository> = {},
  session: RequestHandler = fakeSession
) {
  return createApp({
    ...base,
    assessmentHistory: {
      useCase: createAssessmentHistory({
        save: async () => {},
        list: async () => [],
        remove: async () => false,
        find: async () => null,
        ...repository,
      }),
      session,
    },
  });
}

const historyPath = "/api/assessments/history";
const historyId = "22222222-2222-4222-8222-222222222222";

test.each([
  ["get", historyPath, { list: async () => throwing() }],
  ["get", `${historyPath}/${historyId}`, { find: async () => throwing() }],
  ["delete", `${historyPath}/${historyId}`, { remove: async () => throwing() }],
] as const)(
  "%s %s 처리 중 예상하지 못한 오류는 조회 기록 저장소 장애로 감추지 않고 500 INTERNAL_ERROR로 답한다",
  async (method, path, repository) => {
    const response = await request(historyApp(repository))
      [method](path)
      .expect("Cache-Control", "no-store")
      .expect(500, { code: "INTERNAL_ERROR" });

    expect(response.text).not.toContain("내부 비밀 메시지");
  }
);

test.each([
  ["get", historyPath],
  ["get", `${historyPath}/${historyId}`],
  ["delete", `${historyPath}/${historyId}`],
] as const)(
  "%s %s는 세션 저장소에 연결하지 못하면 503 ASSESSMENT_HISTORY_UNAVAILABLE로 답한다",
  async (method, path) => {
    await request(
      historyApp({}, (_request, _response, next) =>
        next(new Error("session store"))
      )
    )
      [method](path)
      .expect("Cache-Control", "no-store")
      .expect(503, { code: "ASSESSMENT_HISTORY_UNAVAILABLE" });
  }
);

test("조회 기록 경로는 기존 400·404 오류 본문을 유지한다", async () => {
  const app = historyApp();
  for (const query of [{ limit: "0" }, { cursor: "!" }, { cursor: "e30" }]) {
    await request(app)
      .get(historyPath)
      .query(query)
      .expect(400, { code: "INVALID_HISTORY_QUERY" });
  }
  for (const id of ["not-a-uuid", historyId]) {
    await request(app)
      .get(`${historyPath}/${id}`)
      .expect(404, { code: "HISTORY_NOT_FOUND" });
    await request(app)
      .delete(`${historyPath}/${id}`)
      .expect(404, { code: "HISTORY_NOT_FOUND" });
  }
  await request(app)
    .get(historyPath)
    .expect(200, { histories: [], nextCursor: null });
});

test("내부 경로의 응답은 성공·실패와 관계없이 캐시하지 않는다", async () => {
  const app = createApp({
    ...base,
    checkPolicyRelease: async () => throwing(),
  });
  await request(app)
    .get("/internal/health/policy-release")
    .set("x-internal-token", "test-token")
    .expect("Cache-Control", "no-store")
    .expect(500, { code: "INTERNAL_ERROR" });
  await request(app)
    .get("/internal/health")
    .set("x-internal-token", "test-token")
    .expect("Cache-Control", "no-store")
    .expect(200, { mysql: "ok", harness: "ok" });
  await request(app)
    .get("/internal/unknown")
    .expect("Cache-Control", "no-store")
    .expect(404, { code: "NOT_FOUND" });
});

test("의약품 경로는 기존 400·404 오류 본문을 유지한다", async () => {
  const app = createApp({
    ...base,
    loadMedicationDetail: async () => "medication_not_found",
  });
  await request(app)
    .get("/api/medications")
    .query({ q: " " })
    .expect(400, { code: "INVALID_SEARCH_QUERY" });
  await request(app)
    .get("/api/medications/not-a-uuid")
    .expect(400, { code: "INVALID_MEDICATION_ID" });
  await request(app)
    .get(`/api/medications/${medicationId}`)
    .expect(404, { code: "MEDICATION_NOT_FOUND" });
});
