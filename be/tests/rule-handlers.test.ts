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

  test("descriptor로 옮기지 않은 규칙 유형은 handler가 없다", () => {
    expect(ruleHandlerFor("quantity_limit")).toBeUndefined();
    expect(ruleHandlerFor("unknown_rule")).toBeUndefined();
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
