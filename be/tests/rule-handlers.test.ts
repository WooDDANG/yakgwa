import { describe, expect, test } from "vitest";
import { ruleHandlerFor, ruleHandlers } from "../src/policies/rule-handlers.js";

/** 규칙 handler descriptor(#275): ruleType으로 찾고, 파라미터 스키마와 가능한 입력을 제공한다. */
describe("규칙 handler descriptor", () => {
  test("ruleType마다 handler는 하나다", () => {
    const types = ruleHandlers.map(({ ruleType }) => ruleType);
    expect(new Set(types).size).toBe(types.length);
  });

  test("모든 규칙 유형이 handler로 등록돼 있고 모르는 유형은 없다", () => {
    expect(ruleHandlers.map(({ ruleType }) => ruleType).sort()).toEqual([
      "approval_required",
      "concentration_limit",
      "count_limit",
      "days_supply_limit",
      "no_restriction_found",
      "prohibited",
      "quantity_limit",
      "requires_review",
    ]);
    for (const handler of ruleHandlers) {
      expect(ruleHandlerFor(handler.ruleType)).toBe(handler);
      expect(handler.description.trim(), handler.ruleType).not.toBe("");
    }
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
          unknownField: [],
        }).success
      ).toBe(false);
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
