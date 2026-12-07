import { describe, expect, test } from "vitest";
import { ruleParameterSchemas } from "../src/policies/assessment.js";
import { ruleHandlerFor, ruleHandlers } from "../src/policies/rule-handlers.js";

/** 규칙 handler descriptor(#275): ruleType으로 찾고, 파라미터에서 필요 입력을 도출한다. */
describe("규칙 handler descriptor", () => {
  test("ruleType마다 handler는 하나다", () => {
    const types = ruleHandlers.map(({ ruleType }) => ruleType);
    expect(new Set(types).size).toBe(types.length);
  });

  test("정책 원본 적재는 handler의 파라미터 스키마로 검증한다", () => {
    for (const handler of ruleHandlers) {
      expect(ruleParameterSchemas.get(handler.ruleType)).toBe(
        handler.parameterSchema
      );
    }
  });

  test("모든 규칙 유형이 handler로 평가되고, 파라미터 스키마는 handler 목록에서만 만든다", () => {
    expect([...ruleParameterSchemas.keys()].sort()).toEqual([
      "approval_required",
      "concentration_limit",
      "days_supply_limit",
      "no_restriction_found",
      "prohibited",
      "quantity_limit",
      "requires_review",
    ]);
    expect(ruleHandlerFor("unknown_rule")).toBeUndefined();
  });

  test("수량 상한은 성분 대상만 받고, 나머지 규칙 유형은 적용 대상 유형을 모두 받는다", () => {
    for (const handler of ruleHandlers) {
      expect([...handler.acceptedTargets].sort()).toEqual(
        handler.ruleType === "quantity_limit"
          ? ["INGREDIENTS"]
          : ["ALL", "DESTINATION_CLASS", "INGREDIENTS", "MEDICATION_CLASS"]
      );
    }
  });

  test("필요 입력은 파라미터에서 도출한다", () => {
    const inputs = (ruleType: string, parameters: unknown) => {
      const handler = ruleHandlerFor(ruleType)!;
      return handler.requiredInputs(handler.parameterSchema.parse(parameters));
    };
    expect(inputs("prohibited", {})).toEqual([]);
    expect(inputs("requires_review", {})).toEqual([]);
    expect(
      inputs("quantity_limit", {
        maximum: "100",
        unit: "mg",
        onExceed: "APPROVAL_REQUIRED",
      })
    ).toEqual([
      { source: "BASIC", field: "quantity" },
      { source: "MEDICATION_DATA", field: "ingredientAmount" },
    ]);
    expect(
      inputs("concentration_limit", {
        maximum: 10,
        onExceed: "APPROVAL_REQUIRED",
      })
    ).toEqual([{ source: "MEDICATION_DATA", field: "ingredientPercentage" }]);
  });

  test("규칙 유형마다 설명이 있고, 필요 입력은 언제나 capability의 가능한 입력 안에 있다", () => {
    const samples: Record<string, unknown[]> = {
      quantity_limit: [
        { maximum: "100", unit: "mg", onExceed: "APPROVAL_REQUIRED" },
      ],
      concentration_limit: [{ maximum: 10, onExceed: "APPROVAL_REQUIRED" }],
      days_supply_limit: [
        { maxDays: 30, doseSource: "APPROVED_MAX", onExceed: "PROHIBITED" },
        { maxDays: 30, doseSource: "TRAVELER", onExceed: "PROHIBITED" },
      ],
    };
    for (const handler of ruleHandlers) {
      expect(handler.description.trim(), handler.ruleType).not.toBe("");
      const required = (samples[handler.ruleType] ?? [{}]).flatMap(
        (parameters) =>
          handler.requiredInputs(handler.parameterSchema.parse(parameters))
      );
      // 표본 파라미터의 필요 입력을 모으면 가능한 입력과 같다(빠진 것도, 남는 것도 없다)
      expect(
        new Set(required.map((input) => JSON.stringify(input))),
        handler.ruleType
      ).toEqual(
        new Set(handler.possibleInputs.map((input) => JSON.stringify(input)))
      );
    }
  });

  describe("며칠분 기준(days_supply_limit)", () => {
    const handler = ruleHandlerFor("days_supply_limit")!;
    const parse = (parameters: unknown) =>
      handler.parameterSchema.safeParse(parameters);

    test("handler가 있고 파라미터 스키마로 형식을 검증한다", () => {
      expect(handler).toBeDefined();
      expect(
        parse({
          maxDays: 30,
          doseSource: "TRAVELER",
          onExceed: "APPROVAL_REQUIRED",
        }).success
      ).toBe(true);
      expect(
        parse({ maxDays: 0, doseSource: "TRAVELER", onExceed: "PROHIBITED" })
          .success
      ).toBe(false);
      expect(
        parse({
          maxDays: 30,
          doseSource: "TRAVELER",
          onExceed: "PROHIBITED",
          requiredInputs: [],
        }).success
      ).toBe(false);
    });

    test("허가 1일 최대 복용량 기준은 반입 수량과 검토 품목 데이터를 요구한다", () => {
      const params = parse({
        maxDays: 60,
        doseSource: "APPROVED_MAX",
        onExceed: "APPROVAL_REQUIRED",
      }).data;
      expect(handler.requiredInputs(params)).toEqual([
        { source: "BASIC", field: "quantity" },
        { source: "MEDICATION_DATA", field: "maxDaily" },
      ]);
    });

    test("본인 1일 복용량 기준은 반입 수량과 추가 질문을 요구한다", () => {
      const params = parse({
        maxDays: 30,
        doseSource: "TRAVELER",
        onExceed: "APPROVAL_REQUIRED",
      }).data;
      expect(handler.requiredInputs(params)).toEqual([
        { source: "BASIC", field: "quantity" },
        { source: "FOLLOW_UP", kind: "TRAVELER_DAILY_DOSE" },
      ]);
    });

    test("현재 판정이 받는 적용 대상 유형을 모두 받는다", () => {
      expect([...handler.acceptedTargets].sort()).toEqual([
        "ALL",
        "DESTINATION_CLASS",
        "INGREDIENTS",
        "MEDICATION_CLASS",
      ]);
    });
  });
});
