import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/total_amount_max.ts";
import { makeInput, makeRule } from "../_helpers.ts";

const rule = makeRule({
  condition_type: "TOTAL_AMOUNT_MAX",
  value: 1.2,
  unit: "g",
});

describe("TOTAL_AMOUNT_MAX", () => {
  it("단위를 mg로 맞춰 비교한다", () => {
    expect(
      handle(rule, makeInput({ totalAmount: { value: 1500, unit: "mg" } }))
        .triggered
    ).toBe(true);
    expect(
      handle(rule, makeInput({ totalAmount: { value: 1200, unit: "mg" } }))
        .triggered
    ).toBe(false);
  });

  it("같은 비질량 단위(정)는 그대로 비교한다", () => {
    const tablets = makeRule({
      condition_type: "TOTAL_AMOUNT_MAX",
      value: 90,
      unit: "tablets",
    });
    expect(
      handle(
        tablets,
        makeInput({ totalAmount: { value: 120, unit: "tablets" } })
      ).triggered
    ).toBe(true);
  });

  it("비교할 수 없는 단위나 총량을 모르면 UNKNOWN", () => {
    expect(
      handle(rule, makeInput({ totalAmount: { value: 3, unit: "tablets" } }))
        .verdict
    ).toBe("UNKNOWN");
    expect(handle(rule, makeInput()).verdict).toBe("UNKNOWN");
  });
});
