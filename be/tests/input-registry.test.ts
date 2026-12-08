import { describe, expect, test } from "vitest";
import {
  answerValueProblem,
  currentQuestionId,
  followUpQuestionFor,
  inputRegistry,
} from "../src/policies/input-registry.js";
import { ruleHandlers } from "../src/policies/rule-handlers.js";

/** Input Registry(#280, ADR-0008): 판단 기준이 요구하는 입력 필드의 공통 정의 */
const medicationId = "11111111-1111-4111-8111-111111111111";
const subject = { medicationId, productName: "가상정", unit: "tablet" };

describe("공통 Input Registry", () => {
  test("본인 1일 복용량 필드가 등록돼 있고, 모든 규칙 handler의 가능한 입력이 레지스트리에 있다", () => {
    expect(inputRegistry.get("medication.dailyDose")).toMatchObject({
      source: "USER",
      kind: "quantity",
    });
    for (const handler of ruleHandlers) {
      for (const fieldId of handler.possibleInputs) {
        expect(inputRegistry.has(fieldId), fieldId).toBe(true);
      }
    }
  });
});

describe("레지스트리 필드에서 만든 추가 질문", () => {
  test("본인 1일 복용량 질문은 fieldId·kind·constraints를 담고 반입 수량 단위로 묻는다", () => {
    expect(
      followUpQuestionFor("medication.dailyDose", subject, "AWAITING_ANSWER")
    ).toEqual({
      questionId: `medication.dailyDose:${medicationId}`,
      fieldId: "medication.dailyDose",
      kind: "quantity",
      medicationId,
      unit: "tablet",
      constraints: { unit: "tablet", exclusiveMinimum: 0 },
      state: "AWAITING_ANSWER",
      prompt: "가상정을(를) 하루에 몇 tablet씩 복용하나요?",
    });
  });

  test.each([
    "medication.maxDaily",
    "ingredient.amount",
    "ingredient.percentage",
    "ingredient.totalAmount",
  ])("CATALOG·DERIVED 필드 %s는 추가 질문이 되지 않는다", (fieldId) => {
    expect(inputRegistry.get(fieldId)?.source).not.toBe("USER");
    expect(
      followUpQuestionFor(fieldId, subject, "AWAITING_ANSWER")
    ).toBeUndefined();
  });

  test("기본 입력(반입 수량)과 레지스트리에 없는 필드는 추가 질문이 되지 않는다", () => {
    expect(
      followUpQuestionFor("medication.quantity", subject, "AWAITING_ANSWER")
    ).toBeUndefined();
    expect(
      followUpQuestionFor("medication.unknown", subject, "AWAITING_ANSWER")
    ).toBeUndefined();
  });
});

describe("예전 질문 ID", () => {
  test("TRAVELER_DAILY_DOSE:<medicationId>는 medication.dailyDose:<medicationId>로 옮긴다", () => {
    expect(currentQuestionId(`TRAVELER_DAILY_DOSE:${medicationId}`)).toBe(
      `medication.dailyDose:${medicationId}`
    );
  });

  test("지금의 질문 ID와 모르는 ID는 그대로 둔다", () => {
    for (const questionId of [
      `medication.dailyDose:${medicationId}`,
      `LENGTH_OF_STAY:${medicationId}`,
      "no-separator",
    ])
      expect(currentQuestionId(questionId)).toBe(questionId);
  });
});

describe("추가 질문 답 검증", () => {
  const rx = (fieldId: string) => `${fieldId}:${medicationId}`;

  test.each([
    [rx("medication.dailyDose"), { amount: 1.5 }],
    [rx("TRAVELER_DAILY_DOSE"), { amount: 2 }],
    // 레지스트리의 추가 질문 필드가 아닌 답은 지금 필요 없는 답이라 검사하지 않는다.
    [rx("example.unknown"), "아무 값"],
    ["medication.dailyDose", true],
  ])("%s에 %j로 답하면 받는다", (questionId, value) => {
    expect(answerValueProblem({ questionId, value })).toBeUndefined();
  });

  test.each([
    [rx("medication.dailyDose"), true],
    [rx("medication.dailyDose"), "2"],
    [rx("medication.dailyDose"), { amount: 0 }],
    [rx("TRAVELER_DAILY_DOSE"), true],
  ])("%s에 %j로 답하면 거절한다", (questionId, value) => {
    expect(answerValueProblem({ questionId, value })).toEqual(
      expect.any(String)
    );
  });

  test("모름 답은 받는다", () => {
    expect(
      answerValueProblem({
        questionId: rx("medication.dailyDose"),
        dontKnow: true,
      })
    ).toBeUndefined();
  });
});
