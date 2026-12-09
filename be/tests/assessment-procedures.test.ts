import { fileURLToPath } from "node:url";
import request from "supertest";
import { expect, test } from "vitest";
import { travelerDoseQuestionId } from "../src/policies/days-supply.js";
import {
  parsePolicyFiles,
  readPolicyFilesFromDirectory,
} from "../src/loaders/policy-release/policy-files.js";
import { policyAssessmentBatch } from "../src/loaders/policy-release/policy-simulation.js";
import {
  testPolicyCommitSha,
  type PolicyFixture,
} from "./support/policy-catalog.js";
import {
  createTestApp,
  saveOnlyHistoryRepository,
} from "./support/test-app.js";
import {
  storedAssessmentInput,
  storedAssessmentSnapshot,
} from "../src/entity/assessment-history.js";
import {
  createAssessmentHistory,
  type AssessmentHistoryRepository,
} from "../src/services/assessment-history.js";

const medicationId = "11111111-1111-4111-8111-111111111111";

async function japanPolicyFixture(): Promise<PolicyFixture> {
  const files = await readPolicyFilesFromDirectory(
    fileURLToPath(new URL("../../data/policies", import.meta.url))
  );
  const { policy, medications } = policyAssessmentBatch(
    parsePolicyFiles(files),
    "JP",
    testPolicyCommitSha
  );
  return {
    reviewedOn: policy.reviewedOn,
    medications: [{ medicationId, data: medications.get("200200234")! }],
    regulations: policy.rules.map((rule) => ({ countryCode: "JP", rule })),
  };
}

/**
 * 일본 처방약 일수 규정은 처방 1일 복용량(본인 답)으로 며칠분을 계산한다.
 * `dailyDose`가 없으면 본인 1일 복용량에 답하지 않은 요청이다.
 */
async function submit(
  client: ReturnType<typeof request.agent>,
  quantity: number,
  dailyDose: number | null = 1
) {
  const response = await client
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [{ medicationId, quantity, unit: "tablet" }],
      answers:
        dailyDose === null
          ? []
          : [
              {
                questionId: travelerDoseQuestionId(medicationId),
                value: { amount: dailyDose, unit: "tablet" },
              },
            ],
    })
    .expect(200);
  return response.body;
}

function historyRepository(legacy = false): AssessmentHistoryRepository {
  const records = new Map<
    string,
    NonNullable<Awaited<ReturnType<AssessmentHistoryRepository["find"]>>>
  >();
  return {
    ...saveOnlyHistoryRepository(),
    async save(sessionId, input, snapshot) {
      const stored = structuredClone(snapshot);
      if (legacy)
        for (const medication of stored.medications) {
          Reflect.deleteProperty(medication, "requiredProcedures");
        }
      records.set(JSON.stringify([sessionId, snapshot.historyId]), {
        snapshot: storedAssessmentSnapshot.parse(stored),
        input: storedAssessmentInput.parse(input),
      });
    },
    async find(sessionId, historyId) {
      return records.get(JSON.stringify([sessionId, historyId])) ?? null;
    },
  };
}

test("새 판정 기록을 조회하면 필요 절차와 근거가 저장 당시와 같다", async () => {
  const client = request.agent(
    createTestApp({
      fixture: await japanPolicyFixture(),
      history: { useCase: createAssessmentHistory(historyRepository()) },
    })
  );
  const assessed = await submit(client, 31);
  const history = await client
    .get("/api/assessments/history/" + assessed.historyId)
    .expect(200);

  expect(history.body.medications[0].requiredProcedures).toHaveLength(2);
  expect(history.body.medications[0].requiredProcedures).toEqual(
    assessed.medications[0].requiredProcedures
  );
});

test("필요 절차 이전의 기록은 저장된 대표 다음 행동으로 조회한다", async () => {
  const client = request.agent(
    createTestApp({
      fixture: await japanPolicyFixture(),
      history: { useCase: createAssessmentHistory(historyRepository(true)) },
    })
  );
  const assessed = await submit(client, 31);
  const history = await client
    .get("/api/assessments/history/" + assessed.historyId)
    .expect(200);

  expect(history.body.medications[0]).not.toHaveProperty("requiredProcedures");
  expect(history.body.medications[0].nextAction).toContain("수입확인증");
});

test("반입 금지 품목의 절차만 숨기고 다른 품목의 의사 증빙은 유지한다", async () => {
  const fixture = await japanPolicyFixture();
  const prohibitedId = "22222222-2222-4222-8222-222222222222";
  const reviewed = fixture.medications![0];
  fixture.medications!.push({
    medicationId: prohibitedId,
    data: {
      ...reviewed.data,
      productName: "반입 금지 성분을 포함한 테스트 정제",
      ingredients: [
        ...reviewed.data.ingredients,
        {
          ...reviewed.data.ingredients[0],
          ingredientId: "amfetamine",
          whoInn: "amfetamine",
        },
      ],
    },
  });
  const response = await request(createTestApp({ fixture }))
    .post("/api/assessments")
    .send({
      destination: "JP",
      medications: [prohibitedId, medicationId].map((id) => ({
        medicationId: id,
        quantity: 31,
        unit: "tablet",
      })),
    })
    .expect(200);

  expect(response.body.medications).toMatchObject([
    {
      medicationId: prohibitedId,
      status: "PROHIBITED",
      requiredProcedures: [],
      rules: expect.arrayContaining([
        expect.objectContaining({ id: "jp-prohibited", status: "PROHIBITED" }),
      ]),
    },
    {
      medicationId,
      requiredProcedures: expect.arrayContaining([
        expect.objectContaining({ type: "DOCTOR_CERTIFICATE" }),
      ]),
    },
  ]);
});

test("같은 의사 증빙 절차를 한 번 안내하고 모든 근거 규칙을 보존한다", async () => {
  const fixture = await japanPolicyFixture();
  const quantityRule = fixture.regulations!.find(
    ({ rule }) => rule.id === "jp-psychotropic-modafinil"
  )!;
  fixture.regulations!.push({
    ...quantityRule,
    rule: { ...quantityRule.rule, id: "additional-modafinil-rule" },
  });
  const client = request.agent(createTestApp({ fixture }));
  const result = await submit(client, 31);

  expect(result.medications[0].requiredProcedures).toHaveLength(2);
  expect(result.medications[0].requiredProcedures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "DOCTOR_CERTIFICATE",
        basis: expect.arrayContaining([
          expect.objectContaining({ ruleId: "jp-psychotropic-modafinil" }),
          expect.objectContaining({ ruleId: "additional-modafinil-rule" }),
        ]),
      }),
    ])
  );
});

test("성분 함량이 없으면 총량만 보류하고 확인된 수입확인증 신청을 안내한다", async () => {
  const fixture = await japanPolicyFixture();
  fixture.medications![0].data.ingredients[0].amount = null;
  const client = request.agent(createTestApp({ fixture }));
  const result = await submit(client, 31);

  expect(result.medications[0]).toMatchObject({
    status: "UNKNOWN",
    requiredProcedures: [{ type: "IMPORT_CONFIRMATION" }],
    rules: expect.arrayContaining([
      expect.objectContaining({
        id: "jp-psychotropic-modafinil",
        status: "UNKNOWN",
        reason: expect.stringContaining("함량과 단위"),
      }),
    ]),
  });
});

test("본인 1일 복용량을 모르면 며칠분 기준을 판단 보류하고 질문한다", async () => {
  const client = request.agent(
    createTestApp({ fixture: await japanPolicyFixture() })
  );
  const result = await submit(client, 31, null);

  expect(result.questions).toEqual([
    expect.objectContaining({
      questionId: travelerDoseQuestionId(medicationId),
      state: "AWAITING_ANSWER",
    }),
  ]);
  expect(result.medications[0].rules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "jp-days-supply-prescription",
        status: "UNKNOWN",
      }),
    ])
  );
});

test("본인 1일 복용량에 답하면 그 복용량으로 며칠분을 계산한다", async () => {
  const client = request.agent(
    createTestApp({ fixture: await japanPolicyFixture() })
  );
  const result = await submit(client, 31);

  expect(result.medications[0].rules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "jp-days-supply-prescription",
        status: "APPROVAL_REQUIRED",
        reason: expect.stringContaining("31"),
      }),
    ])
  );
});

test("프로비질정 정확히 30일분은 경계라 판단 보류하고 수입확인증 확인을 안내한다", async () => {
  const client = request.agent(
    createTestApp({ fixture: await japanPolicyFixture() })
  );
  const result = await submit(client, 30);

  expect(result.medications[0]).toMatchObject({
    status: "UNKNOWN",
    rules: expect.arrayContaining([
      expect.objectContaining({
        id: "jp-days-supply-prescription",
        status: "UNKNOWN",
        reason: expect.stringContaining("정확히 30일분"),
      }),
    ]),
  });
});

test("프로비질정 30일분 미만은 며칠분과 총량 모두 기준 이내라 필요 절차가 없다", async () => {
  const client = request.agent(
    createTestApp({ fixture: await japanPolicyFixture() })
  );
  const result = await submit(client, 29);

  expect(result.medications[0]).toMatchObject({
    status: "NO_RESTRICTION_FOUND",
    requiredProcedures: [],
    rules: expect.arrayContaining([
      expect.objectContaining({
        id: "jp-days-supply-prescription",
        status: "NO_RESTRICTION_FOUND",
      }),
      expect.objectContaining({
        id: "jp-psychotropic-modafinil",
        status: "NO_RESTRICTION_FOUND",
      }),
    ]),
  });
});

test("프로비질정 31정은 수입확인증 신청과 의사 증빙 휴대를 함께 안내한다", async () => {
  const client = request.agent(
    createTestApp({ fixture: await japanPolicyFixture() })
  );
  const {
    medications: [medication],
  } = await submit(client, 31);

  expect(medication).toMatchObject({
    status: "APPROVAL_REQUIRED",
    nextAction: expect.any(String),
  });
  expect(medication.requiredProcedures).toHaveLength(2);
  expect(medication.requiredProcedures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "IMPORT_CONFIRMATION",
        guidance: expect.stringContaining("수입확인증"),
        basis: expect.arrayContaining([
          expect.objectContaining({
            ruleId: "jp-days-supply-prescription",
            evidence: expect.arrayContaining([
              expect.objectContaining({
                url: expect.stringContaining("www.mhlw.go.jp/"),
              }),
            ]),
          }),
          expect.objectContaining({ ruleId: "jp-psychotropic-one-month" }),
        ]),
      }),
      expect.objectContaining({
        type: "DOCTOR_CERTIFICATE",
        guidance: expect.stringContaining("증명 서류"),
        basis: [
          expect.objectContaining({
            ruleId: "jp-psychotropic-modafinil",
            evidence: expect.arrayContaining([
              expect.objectContaining({
                url: expect.stringContaining("www.ncd.mhlw.go.jp/"),
              }),
            ]),
          }),
        ],
      }),
    ])
  );
});
