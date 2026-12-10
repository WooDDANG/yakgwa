import request from "supertest";
import { afterEach, describe, expect, test, vi } from "vitest";
import { assessmentResponse } from "../src/dto/assessment-history.dto.js";
import {
  assessmentDisclaimer,
  policyChangedNotice,
} from "../src/entity/assessment.js";
import type { AssessmentInput } from "../src/entity/assessment.js";
import type { AssessmentSnapshot } from "../src/entity/assessment-history.js";
import type { AssessmentRule } from "../src/entity/assessment.js";
import { judgementSessionLifetimeMs } from "../src/entity/judgement-session.js";
import { scheduleJudgementSessionCleanup } from "../src/loaders/judgement-session-cleanup.js";
import { createAssessmentHistory } from "../src/services/assessment-history.js";
import type { JudgementSessionRepository } from "../src/services/judgement-session.js";
import type { PolicyFixture } from "./support/policy-catalog.js";
import {
  createTestApp,
  inMemoryJudgementSessions,
  saveOnlyHistoryRepository,
} from "./support/test-app.js";

/**
 * 판정 세션(#283, ADR-0018). 답변 요청은 현재 정책으로 판정하고 세션이 발급한 추가 질문의
 * 답만 쓰며, 세션이 만료되면 409로 알린다.
 * 규정 값은 가상이다.
 */
const rx = "11111111-1111-4111-8111-111111111111";
const otc = "22222222-2222-4222-8222-222222222222";

const rule: AssessmentRule = {
  id: "jp-rx-days",
  type: "days_supply_limit",
  parameters: {
    maxDays: 30,
    doseSource: "TRAVELER",
    onExceed: "APPROVAL_REQUIRED",
  },
  targetType: "MEDICATION_CLASS",
  targetMedicationClass: "PRESCRIPTION",
  targetIngredientIds: [],
  evidence: [{ url: "https://example.test/jp", locator: "제2조" }],
};

function medication(
  medicationId: string,
  medicationClass: "OTC" | "PRESCRIPTION"
) {
  return {
    medicationId,
    data: {
      productName: `가상 ${medicationClass}정`,
      medicationClass,
      maxDaily: null,
      ingredients: [
        {
          ingredientId: `${medicationClass}-ingredient`,
          whoInn: `${medicationClass}-ingredient`,
          amount: "10",
          amountUnit: "mg",
          basisQuantity: "1",
          basisUnit: "tablet",
        },
      ],
    },
  };
}

function fixture(releaseId: string): PolicyFixture {
  return {
    release: { id: releaseId, policyCommitSha: releaseId.padEnd(40, "0") },
    medications: [medication(rx, "PRESCRIPTION"), medication(otc, "OTC")],
    regulations: [
      { countryCode: "JP", rule },
      // 목적지를 바꾼 요청을 재현하려고 같은 기준을 한국 입국에도 둔다.
      { countryCode: "KR", rule: { ...rule, id: "kr-rx-days" } },
    ],
  };
}

const rxQuestionId = `medication.dailyDose:${rx}`;
const rxLine = { medicationId: rx, quantity: 60, unit: "tablet" };
const answer = (questionId: string, amount = 2) => ({
  questionId,
  value: { amount },
});

type App = ReturnType<typeof createTestApp>;

function post(app: App, body: object) {
  return request(app)
    .post("/api/assessments")
    .send({ destination: "JP", medications: [rxLine], ...body });
}

async function assess(app: App, body: object = {}) {
  const response = await post(app, body).expect(200);
  return assessmentResponse.parse(response.body);
}

const daysRuleStatus = (result: Awaited<ReturnType<typeof assess>>) =>
  result.medications[0]!.rules.find(({ id }) => id.endsWith("-rx-days"))!
    .status;

describe("판정 세션", () => {
  test("판정 응답에 판정 세션 ID가 있고, 같은 세션의 답변 요청은 같은 판정 세션을 잇는다", async () => {
    const app = createTestApp({ fixture: fixture("release-1") });
    const first = await assess(app);

    expect(first.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.questions).toMatchObject([
      { questionId: rxQuestionId, state: "AWAITING_ANSWER" },
    ]);

    const answered = await assess(app, {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });
    expect(answered).toMatchObject({
      sessionId: first.sessionId,
      policyVersion: "release-1",
    });
    expect(answered.questions).toMatchObject([
      { questionId: rxQuestionId, state: "ANSWERED" },
    ]);
    expect(daysRuleStatus(answered)).toBe("NO_RESTRICTION_FOUND");
  });

  test("sessionId 없는 요청은 예전처럼 답을 쓰고 새 판정 세션을 시작한다", async () => {
    const app = createTestApp({ fixture: fixture("release-1") });
    const first = await assess(app, { answers: [answer(rxQuestionId)] });
    const second = await assess(app, { answers: [answer(rxQuestionId)] });

    expect(daysRuleStatus(first)).toBe("NO_RESTRICTION_FOUND");
    expect(second.sessionId).not.toBe(first.sessionId);
  });

  test("세션이 발급하지 않은 질문의 답은 무시한다", async () => {
    const app = createTestApp({ fixture: fixture("release-1") });
    // 수량이 없으면 며칠분 질문을 발급하지 않는다.
    const first = await assess(app, { medications: [{ medicationId: rx }] });
    expect(first.questions).toEqual([]);

    const answered = await assess(app, {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });
    expect(answered.questions).toMatchObject([
      { questionId: rxQuestionId, state: "AWAITING_ANSWER" },
    ]);
    expect(daysRuleStatus(answered)).toBe("UNKNOWN");

    // 이번 판정이 발급한 질문이므로 다음 답변 요청에서는 쓴다.
    const next = await assess(app, {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });
    expect(daysRuleStatus(next)).toBe("NO_RESTRICTION_FOUND");
  });

  test.each([
    ["예전 질문 ID", `TRAVELER_DAILY_DOSE:${rx}`],
    ["대문자 품목 ID", `medication.dailyDose:${rx.toUpperCase()}`],
  ])(
    "%s로 보낸 답도 세션이 발급한 질문의 답으로 쓴다",
    async (_name, questionId) => {
      const app = createTestApp({ fixture: fixture("release-1") });
      const first = await assess(app);
      const answered = await assess(app, {
        sessionId: first.sessionId,
        answers: [answer(questionId, 1.5)],
      });
      expect(daysRuleStatus(answered)).toBe("APPROVAL_REQUIRED");
    }
  );

  test("목적지를 바꾸면 세션이 발급한 질문의 답을 쓰지 않는다", async () => {
    const app = createTestApp({ fixture: fixture("release-1") });
    const first = await assess(app);
    const moved = await assess(app, {
      destination: "KR",
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });
    expect(moved.questions).toMatchObject([
      { questionId: rxQuestionId, state: "AWAITING_ANSWER" },
    ]);
  });

  test("정책이 바뀐 뒤의 답변 요청은 409 없이 현재 정책으로 다시 판정하고, 바뀐 응답에서만 안내한다", async () => {
    const saved: AssessmentSnapshot[] = [];
    const useCase = createAssessmentHistory({
      ...saveOnlyHistoryRepository(),
      async save(_sessionId, _input, snapshot) {
        saved.push(snapshot);
      },
    });
    const sessions = inMemoryJudgementSessions();
    const before = createTestApp({ fixture: fixture("release-1"), sessions });
    const after = createTestApp({
      fixture: fixture("release-2"),
      sessions,
      history: { useCase },
    });
    const first = await assess(before);
    expect(first.disclaimer).toBe(assessmentDisclaimer);

    const body = {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    };
    const answered = await assess(after, body);
    expect(answered).toMatchObject({
      sessionId: first.sessionId,
      policyVersion: "release-2",
      disclaimer: `${policyChangedNotice} ${assessmentDisclaimer}`,
    });
    expect(daysRuleStatus(answered)).toBe("NO_RESTRICTION_FOUND");

    expect((await assess(after, body)).disclaimer).toBe(assessmentDisclaimer);
    // 안내는 조회 기록 스냅샷에는 저장하지 않는다.
    expect(
      saved.every(({ disclaimer }) => disclaimer === assessmentDisclaimer)
    ).toBe(true);
  });

  test("새 정책이 새로 묻는 질문은 앞서 받은 답을 쓰지 않고 다시 발급한다", async () => {
    const sessions = inMemoryJudgementSessions();
    const before = createTestApp({
      fixture: { ...fixture("release-1"), regulations: [] },
      sessions,
    });
    const after = createTestApp({ fixture: fixture("release-2"), sessions });
    const first = await assess(before);
    expect(first.questions).toEqual([]);

    const answered = await assess(after, {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });
    expect(answered.questions).toMatchObject([
      { questionId: rxQuestionId, state: "AWAITING_ANSWER" },
    ]);
  });

  test("만료된 세션과 없는 세션은 409 JUDGEMENT_SESSION_EXPIRED를 받는다", async () => {
    let now = new Date("2026-12-07T00:00:00Z");
    const app = createTestApp({
      fixture: fixture("release-1"),
      now: () => now,
    });
    const first = await assess(app);

    now = new Date(now.getTime() + judgementSessionLifetimeMs - 1);
    await post(app, { sessionId: first.sessionId }).expect(200);

    now = new Date(now.getTime() + 1);
    const expired = await post(app, { sessionId: first.sessionId }).expect(409);
    expect(expired.body).toEqual({ code: "JUDGEMENT_SESSION_EXPIRED" });

    const unknown = await post(app, {
      sessionId: "99999999-9999-4999-8999-999999999999",
    }).expect(409);
    expect(unknown.body).toEqual({ code: "JUDGEMENT_SESSION_EXPIRED" });
  });

  test("판정 세션 ID가 UUID가 아니면 요청 형식 오류다", async () => {
    const app = createTestApp({ fixture: fixture("release-1") });
    const response = await post(app, { sessionId: "not-a-uuid" }).expect(400);
    expect(response.body.code).toBe("INVALID_ASSESSMENT_REQUEST");
  });

  test.each([
    [
      "읽기",
      { find: () => Promise.reject(new Error("down")) },
      { sessionId: "99999999-9999-4999-8999-999999999999" },
    ],
    ["저장", { create: () => Promise.reject(new Error("down")) }, {}],
  ] satisfies [string, Partial<JudgementSessionRepository>, object][])(
    "판정 세션 저장소 %s에 실패하면 503 JUDGEMENT_SESSION_UNAVAILABLE을 받는다",
    async (_name, broken, body) => {
      const sessions = { ...inMemoryJudgementSessions(), ...broken };
      const app = createTestApp({ fixture: fixture("release-1"), sessions });
      const response = await post(app, body).expect(503);
      expect(response.body).toEqual({ code: "JUDGEMENT_SESSION_UNAVAILABLE" });
    }
  );

  test("조회 기록에는 판정 세션 ID 없이 판정에 쓴 입력만 저장해, 재조회가 세션과 무관하게 최신 정책 버전으로 판정된다", async () => {
    const saved: AssessmentInput[] = [];
    const repository = saveOnlyHistoryRepository();
    const useCase = createAssessmentHistory({
      ...repository,
      async save(_sessionId, input) {
        saved.push(input);
      },
    });
    const sessions = inMemoryJudgementSessions();
    const before = createTestApp({
      fixture: fixture("release-1"),
      sessions,
      history: { useCase },
    });
    const first = await assess(before, { medications: [{ medicationId: rx }] });
    await assess(before, {
      sessionId: first.sessionId,
      answers: [answer(rxQuestionId)],
    });

    // 발급하지 않은 질문의 답은 조회 기록 입력에도 남기지 않는다.
    expect(saved[1]).toEqual({
      destination: "JP",
      medications: [rxLine],
      answers: [],
    });
    expect(saved.every((input) => !("sessionId" in input))).toBe(true);

    // 재조회는 저장된 입력을 sessionId 없이 보내므로 새 정책 버전으로 판정된다.
    const after = createTestApp({ fixture: fixture("release-2"), sessions });
    const rerun = await assess(after, saved[1]!);
    expect(rerun.policyVersion).toBe("release-2");
  });
});

describe("만료된 판정 세션 정리", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("주기마다 만료된 세션만 지운다", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-07T00:00:00Z") });
    const repository = inMemoryJudgementSessions();
    const session = (id: string, expiresAt: string) => ({
      id,
      policyVersion: "release-1",
      issuedQuestionIds: [],
      lastInput: { destination: "JP", medications: [rxLine] },
      expiresAt: new Date(expiresAt),
    });
    await repository.create(session("expired", "2026-12-07T00:30:00Z"));
    await repository.create(session("alive", "2026-12-08T00:00:00Z"));

    const stop = scheduleJudgementSessionCleanup(
      repository,
      undefined,
      1000 * 60 * 60
    );
    expect([...repository.sessions.keys()]).toEqual(["expired", "alive"]);

    await vi.advanceTimersByTimeAsync(1000 * 60 * 60);
    expect([...repository.sessions.keys()]).toEqual(["alive"]);
    await stop();
  });

  test("정리에 실패해도 다음 주기에 다시 지운다", async () => {
    vi.useFakeTimers();
    const deleteExpired = vi
      .fn<JudgementSessionRepository["deleteExpired"]>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(1);
    const stop = scheduleJudgementSessionCleanup(
      { deleteExpired },
      undefined,
      1000
    );

    await vi.advanceTimersByTimeAsync(2000);
    expect(deleteExpired).toHaveBeenCalledTimes(2);
    await stop();
  });
});
