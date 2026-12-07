import { describe, expect, test } from "vitest";
import {
  currentQuestionId,
  followUpQuestionFor,
  inputRegistry,
  parseInputRegistry,
} from "../src/policies/input-registry.js";
import { ruleHandlers } from "../src/policies/rule-handlers.js";

/** Input Registry(#280, ADR-0008): 판단 기준이 요구하는 입력 필드의 공통 정의 */
const medicationId = "11111111-1111-4111-8111-111111111111";
const subject = { medicationId, productName: "가상정", unit: "tablet" };

const dailyDose = {
  fieldId: "medication.dailyDose",
  scope: "MEDICATION",
  source: "USER",
  collectedAs: "FOLLOW_UP",
  kind: "quantity",
  description: "본인 1일 복용량",
  prompt: { ko: "{productName}을(를) 하루에 몇 {unit}씩 복용하나요?" },
  constraints: { unit: { from: "WITH_VALUE" }, exclusiveMinimum: 0 },
};

describe("레지스트리 검증(CT02)", () => {
  test("공통 레지스트리는 시작할 때 검증을 통과한다", () => {
    expect(inputRegistry.get("medication.dailyDose")).toMatchObject({
      source: "USER",
      kind: "quantity",
    });
  });

  test("필드 ID가 중복되면 실패한다", () => {
    expect(() => parseInputRegistry([dailyDose, dailyDose])).toThrow(
      "필드 ID가 중복됩니다: medication.dailyDose"
    );
  });

  test("알 수 없는 kind는 실패한다", () => {
    expect(() =>
      parseInputRegistry([{ ...dailyDose, kind: "text", constraints: {} }])
    ).toThrow();
  });

  test.each([
    ["제약 없음", undefined],
    ["단위 없음", { exclusiveMinimum: 0 }],
    ["빈 고정 단위", { unit: { from: "FIXED", value: "" } }],
  ])("단위 없는 quantity 필드(%s)는 실패한다", (_, constraints) => {
    expect(() => parseInputRegistry([{ ...dailyDose, constraints }])).toThrow();
  });

  test("없는 필드의 단위를 따르는 quantity 필드는 실패한다", () => {
    expect(() =>
      parseInputRegistry([
        {
          ...dailyDose,
          constraints: {
            unit: { from: "SAME_AS", fieldId: "medication.quantity" },
          },
        },
      ])
    ).toThrow("medication.quantity");
  });

  test("추가 질문으로 받는 필드에 질문 문구가 없으면 실패한다", () => {
    expect(() =>
      parseInputRegistry([{ ...dailyDose, prompt: undefined }])
    ).toThrow();
  });

  test("규칙 handler가 요구할 수 있는 입력은 모두 레지스트리에 있다", () => {
    const samples: Record<string, unknown[]> = {
      days_supply_limit: [
        { maxDays: 30, doseSource: "TRAVELER", onExceed: "PROHIBITED" },
        { maxDays: 30, doseSource: "APPROVED_MAX", onExceed: "PROHIBITED" },
      ],
      quantity_limit: [
        { maximum: "100", unit: "mg", onExceed: "APPROVAL_REQUIRED" },
      ],
      concentration_limit: [{ maximum: 10, onExceed: "APPROVAL_REQUIRED" }],
    };
    for (const handler of ruleHandlers) {
      for (const parameters of samples[handler.ruleType] ?? [{}]) {
        for (const fieldId of handler.requiredInputs(
          handler.parameterSchema.parse(parameters)
        ))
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
