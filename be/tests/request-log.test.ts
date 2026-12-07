import type { RequestHandler } from "express";
import request from "supertest";
import { expect, test, vi } from "vitest";
import {
  createLogger,
  type Logger,
  type LogLevel,
} from "../src/config/logger.js";
import { createAssessmentHistory } from "../src/services/assessment-history.js";
import {
  inMemoryPolicyCatalog,
  type InMemoryCatalogOptions,
  type PolicyFixture,
} from "./support/policy-catalog.js";
import {
  createTestApp,
  testInternalToken,
  type TestAppOptions,
} from "./support/test-app.js";

type LogLine = Record<string, unknown> & {
  level: string;
  msg: string;
  reqId?: string;
};

/** 주입한 로거가 남긴 줄을 모은다. */
function captureLogs(level: LogLevel = "info") {
  const lines: LogLine[] = [];
  const logger = createLogger(level, {
    write: (line: string) => lines.push(JSON.parse(line) as LogLine),
  });
  return { logger, lines };
}

/** 응답이 끝난 뒤 남는 요청 완료 줄을 기다린다. */
async function completionOf(lines: LogLine[], reqId: string) {
  return vi.waitFor(() => {
    const line = lines.find(
      (entry) => entry.reqId === reqId && "responseTime" in entry
    );
    if (!line) throw new Error("요청 완료 로그가 아직 없습니다");
    return line;
  });
}

const medicationId = "11111111-1111-4111-8111-111111111111";
const assessmentBody = {
  destination: "JP",
  medications: [{ medicationId, quantity: 6, unit: "tablet" }],
};
/** 활성 정책 버전이 준비된 정책 데이터: 품목 하나와 일본 규정 하나 */
const fixture: PolicyFixture = {
  medications: [
    {
      medicationId,
      data: {
        medicationDataVersion: "medication-version-1",
        productName: "가상 정제",
        imageUrl: null,
        medicationClass: "OTC",
        destinationClasses: null,
        maxDaily: null,
        ingredients: [],
      },
    },
  ],
  regulations: [
    {
      countryCode: "JP",
      rule: {
        id: "jp-no-restriction",
        type: "no_restriction_found",
        parameters: {},
        effectiveFrom: "2026-01-01",
        targetType: "ALL",
        targetMedicationClass: null,
        targetIngredientIds: [],
        evidence: [],
      },
    },
  ],
};

/** fixture로 조립한 앱. 정책 카탈로그와 조회 기록도 같은 로거로 남긴다. */
function appWith(options: TestAppOptions) {
  return createTestApp({ fixture, ...options });
}

/** 저장소 조회 하나가 예상하지 못한 오류를 던지는 정책 카탈로그 */
function failingCatalog(
  logger: Logger,
  repository: InMemoryCatalogOptions["repository"]
) {
  return inMemoryPolicyCatalog(fixture, { logger, repository });
}

function fakeSession(sessionID: string): RequestHandler {
  return (request, _response, next) => {
    Object.assign(request, {
      sessionID,
      session: { save: (done: (error: unknown) => void) => done(null) },
    });
    next();
  };
}

function historyWith(save: () => Promise<void>) {
  return createAssessmentHistory({
    save,
    list: async () => [],
    remove: async () => false,
    find: async () => null,
  });
}

test("모든 요청에 요청 ID·메서드·경로·상태 코드·처리 시간을 남기고 응답 헤더로 요청 ID를 알린다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(appWith({ logger }))
    .get("/api/unknown")
    .expect(404);

  const reqId = response.get("X-Request-Id");
  expect(reqId).toMatch(/^[0-9a-f-]{36}$/);
  const line = await completionOf(lines, reqId!);
  expect(line).toMatchObject({
    level: "info",
    reqId,
    req: { method: "GET", path: "/api/unknown" },
    res: { statusCode: 404 },
  });
  expect(line.responseTime).toEqual(expect.any(Number));
});

test("debug 수준에서도 요청 본문·검색어·쿠키·세션 ID·내부 토큰은 로그에 남지 않는다", async () => {
  const { logger, lines } = captureLogs("debug");
  const sessionId = "session-id-must-not-be-logged";
  const app = appWith({ logger, history: { session: fakeSession(sessionId) } });

  const responses = await Promise.all([
    request(app)
      .get("/api/medications")
      .query({ q: "secretquery 검색어" })
      .set("Cookie", `yakgwa.sid=${sessionId}`),
    request(app)
      .post("/api/assessments")
      .set("Cookie", `yakgwa.sid=${sessionId}`)
      .send(assessmentBody),
    request(app)
      .get("/internal/health")
      .set("x-internal-token", testInternalToken),
  ]);
  for (const response of responses) {
    await completionOf(lines, response.get("X-Request-Id")!);
  }

  // 레이어 로그가 실제로 켜진 상태에서 검사한다.
  expect(lines.map(({ msg }) => msg)).toEqual(
    expect.arrayContaining([
      "정책 데이터 조회 완료",
      "판정 완료",
      "조회 기록 저장 완료",
    ])
  );
  const logged = JSON.stringify(lines);
  for (const secret of [
    "secretquery",
    "검색어",
    encodeURIComponent("검색어"),
    sessionId,
    "test-token",
    medicationId,
    "tablet",
    "x-internal-token",
    "cookie",
  ]) {
    expect(logged).not.toContain(secret);
  }
});

test("검색 중 DB 오류는 같은 요청 ID로 오류 객체를 남기고 500으로 응답한다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(
    appWith({
      logger,
      catalog: failingCatalog(logger, {
        searchMedications: async () => {
          throw new Error("connection refused");
        },
      }),
    })
  )
    .get("/api/medications")
    .query({ q: "정" })
    .expect(500, { code: "INTERNAL_ERROR" });

  const reqId = response.get("X-Request-Id")!;
  await completionOf(lines, reqId);
  expect(lines).toContainEqual(
    expect.objectContaining({
      level: "error",
      reqId,
      err: expect.objectContaining({ message: "connection refused" }),
    })
  );
});

test.each([
  ["no_active_release", { release: null }, {}],
  ["mismatch", {}, { expectedCommit: "b".repeat(40) }],
  ["not_configured", {}, { expectedCommit: null }],
] as const)(
  "정책 버전 상태 %s로 거절한 요청은 그 상태를 원인으로 남긴다",
  async (status, release, options) => {
    const { logger, lines } = captureLogs();
    const catalog = inMemoryPolicyCatalog(
      { ...fixture, ...release },
      { ...options, logger }
    );
    const response = await request(appWith({ logger, catalog }))
      .get("/api/countries")
      .expect(503, { code: "POLICY_RELEASE_UNAVAILABLE" });

    const reqId = response.get("X-Request-Id")!;
    await completionOf(lines, reqId);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "warn",
        reqId,
        policyRelease: status,
      })
    );
  }
);

test("조회 기록 저장 실패는 오류 객체를 남기고 응답은 그대로 503이다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(
    appWith({
      logger,
      history: {
        useCase: historyWith(async () => {
          throw new Error("history table locked");
        }),
        session: fakeSession("session-1"),
      },
    })
  )
    .post("/api/assessments")
    .send(assessmentBody)
    .expect(503, { code: "ASSESSMENT_HISTORY_UNAVAILABLE" });

  const reqId = response.get("X-Request-Id")!;
  await completionOf(lines, reqId);
  expect(lines).toContainEqual(
    expect.objectContaining({
      level: "error",
      reqId,
      err: expect.objectContaining({ message: "history table locked" }),
    })
  );
});

test("세션 저장소 장애는 오류 객체를 남기고 응답은 그대로 503이다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(
    appWith({
      logger,
      history: {
        useCase: historyWith(async () => {}),
        session: (_request, _response, next) =>
          next(new Error("session store")),
      },
    })
  )
    .get("/api/assessments/history")
    .expect(503, { code: "ASSESSMENT_HISTORY_UNAVAILABLE" });

  const reqId = response.get("X-Request-Id")!;
  await completionOf(lines, reqId);
  expect(lines).toContainEqual(
    expect.objectContaining({
      level: "error",
      reqId,
      err: expect.objectContaining({ message: "session store" }),
    })
  );
});

test("전역 오류 핸들러의 500은 요청 완료 줄에 오류 객체를 남기고 응답에는 싣지 않는다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(
    appWith({
      logger,
      catalog: failingCatalog(logger, {
        loadAssessments: async () => {
          throw new Error("내부 비밀 메시지");
        },
      }),
    })
  )
    .post("/api/assessments")
    .send(assessmentBody)
    .expect(500, { code: "INTERNAL_ERROR" });

  const line = await completionOf(lines, response.get("X-Request-Id")!);
  expect(line).toMatchObject({
    level: "error",
    res: { statusCode: 500 },
    err: { message: "내부 비밀 메시지" },
  });
});

test("서버 오류가 아닌 5xx 응답에는 pino-http의 대체 오류를 남기지 않는다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(
    appWith({ logger, fixture: { ...fixture, release: null } })
  )
    .get("/api/countries")
    .expect(503);

  const line = await completionOf(lines, response.get("X-Request-Id")!);
  expect(line).toMatchObject({ level: "error", res: { statusCode: 503 } });
  expect(line).not.toHaveProperty("err");
});

test("debug 수준에서 Service 로그는 요청 ID와 함께 조회 이름·소요 시간·결과 수를 남긴다", async () => {
  const { logger, lines } = captureLogs("debug");
  const response = await request(appWith({ logger }))
    .get("/api/countries")
    .expect(200);

  const reqId = response.get("X-Request-Id")!;
  await completionOf(lines, reqId);
  expect(lines).toContainEqual(
    expect.objectContaining({
      level: "debug",
      reqId,
      useCase: "listDestinations",
      releaseId: "release-1",
      durationMs: expect.any(Number),
      count: 1,
    })
  );
});

test("info 수준에서는 레이어별 debug 로그를 남기지 않는다", async () => {
  const { logger, lines } = captureLogs("info");
  const response = await request(appWith({ logger }))
    .get("/api/countries")
    .expect(200);

  await completionOf(lines, response.get("X-Request-Id")!);
  expect(lines.filter(({ level }) => level === "debug")).toEqual([]);
});

test("실패 응답의 요청 완료 줄에 오류 코드와 검증에 실패한 필드 경로만 남긴다", async () => {
  const { logger, lines } = captureLogs();
  const response = await request(appWith({ logger }))
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [{ medicationId: "not-a-uuid-secret" }],
    })
    .expect(400);

  const line = await completionOf(lines, response.get("X-Request-Id")!);
  expect(line).toMatchObject({
    level: "info",
    failure: {
      code: "INVALID_ASSESSMENT_REQUEST",
      invalidFields: expect.arrayContaining(["medications.0.medicationId"]),
    },
  });
  expect(JSON.stringify(lines)).not.toContain("not-a-uuid-secret");
});
