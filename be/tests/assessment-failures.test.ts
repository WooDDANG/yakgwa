import type { RequestHandler } from "express";
import request from "supertest";
import { expect, test } from "vitest";
import { createAssessmentHistory } from "../src/services/assessment-history.js";
import {
  inMemoryPolicyCatalog,
  type PolicyFixture,
} from "./support/policy-catalog.js";
import { createTestApp, type TestAppOptions } from "./support/test-app.js";

const medicationId = "11111111-1111-4111-8111-111111111111";
const body = {
  destination: "JP",
  medications: [{ medicationId, quantity: 6, unit: "tablet" }],
};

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
};

function appWith(options: TestAppOptions = {}) {
  return createTestApp({ fixture, ...options });
}

// 세션 저장소 없이 조회 기록 경로를 조립하는 테스트용 세션.
function fakeSession(save: () => Error | null = () => null): RequestHandler {
  return (request, _response, next) => {
    Object.assign(request, {
      sessionID: "session-1",
      session: { save: (done: (error: unknown) => void) => done(save()) },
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

test("판정 품목 조회 중 예상하지 못한 오류는 정책 버전 장애로 감추지 않고 500 INTERNAL_ERROR로 답한다", async () => {
  const response = await request(
    appWith({
      catalog: inMemoryPolicyCatalog(fixture, {
        repository: {
          loadAssessments: async () => {
            throw new Error("내부 비밀 메시지");
          },
        },
      }),
    })
  )
    .post("/api/assessments")
    .send(body)
    .expect("Cache-Control", "no-store")
    .expect(500, { code: "INTERNAL_ERROR" });

  expect(response.text).not.toContain("내부 비밀 메시지");
});

test("활성 정책 버전이 없으면 503 POLICY_RELEASE_UNAVAILABLE로 답한다", async () => {
  await request(appWith({ fixture: { ...fixture, release: null } }))
    .post("/api/assessments")
    .send(body)
    .expect("Cache-Control", "no-store")
    .expect(503, { code: "POLICY_RELEASE_UNAVAILABLE" });
});

test("고정한 정책 버전을 판정 중에 찾지 못하면 503 POLICY_RELEASE_UNAVAILABLE로 답한다", async () => {
  await request(
    appWith({
      catalog: inMemoryPolicyCatalog(fixture, {
        repository: { loadAssessments: async () => null },
      }),
    })
  )
    .post("/api/assessments")
    .send(body)
    .expect(503, { code: "POLICY_RELEASE_UNAVAILABLE" });
});

test("활성 정책 버전에 없는 품목은 400 UNSUPPORTED_MEDICATION으로 답한다", async () => {
  await request(appWith())
    .post("/api/assessments")
    .send({
      ...body,
      medications: [
        {
          medicationId: "22222222-2222-4222-8222-222222222222",
          quantity: 1,
          unit: "tablet",
        },
      ],
    })
    .expect(400, { code: "UNSUPPORTED_MEDICATION" });
});

test.each([
  [
    "조회 기록 저장",
    () => fakeSession(),
    async () => Promise.reject(new Error("db")),
  ],
  ["세션 저장", () => fakeSession(() => new Error("session")), async () => {}],
])(
  "%s에 실패하면 503 ASSESSMENT_HISTORY_UNAVAILABLE로 답한다",
  async (_label, session, save) => {
    await request(
      appWith({ history: { useCase: historyWith(save), session: session() } })
    )
      .post("/api/assessments")
      .send(body)
      .expect("Cache-Control", "no-store")
      .expect(503, { code: "ASSESSMENT_HISTORY_UNAVAILABLE" });
  }
);

test("세션 저장소에 연결하지 못하면 판정 전에 503 ASSESSMENT_HISTORY_UNAVAILABLE로 답한다", async () => {
  await request(
    appWith({
      history: {
        useCase: historyWith(async () => {}),
        session: (_request, _response, next) =>
          next(new Error("session store")),
      },
    })
  )
    .post("/api/assessments")
    .send(body)
    .expect("Cache-Control", "no-store")
    .expect(503, { code: "ASSESSMENT_HISTORY_UNAVAILABLE" });
});

test("판정 본문 JSON 파싱 오류 응답도 캐시하지 않는다", async () => {
  await request(appWith())
    .post("/api/assessments")
    .set("Content-Type", "application/json")
    .send("{")
    .expect("Cache-Control", "no-store")
    .expect(400, { code: "INVALID_ASSESSMENT_REQUEST" });
});
