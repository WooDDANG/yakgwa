import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/supply_days_max.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("SUPPLY_DAYS_MAX", () => {
  const rule = makeRule({
    condition_type: "SUPPLY_DAYS_MAX",
    value: 30,
    unit: "days",
  });

  it("기준 일수를 넘으면 걸린다", () => {
    expect(handle(rule, makeInput({ supplyDays: 31 })).triggered).toBe(true);
    expect(handle(rule, makeInput({ supplyDays: 30 })).triggered).toBe(false);
  });

  it("1개월은 30일로 본다", () => {
    const months = makeRule({
      condition_type: "SUPPLY_DAYS_MAX",
      value: 2,
      unit: "months",
    });
    expect(handle(months, makeInput({ supplyDays: 61 })).triggered).toBe(true);
    expect(handle(months, makeInput({ supplyDays: 60 })).triggered).toBe(false);
  });

  it("며칠분인지 모르거나 단위를 모르면 UNKNOWN", () => {
    expect(handle(rule, makeInput()).verdict).toBe("UNKNOWN");
    const weeks = makeRule({
      condition_type: "SUPPLY_DAYS_MAX",
      value: 2,
      unit: "weeks",
    });
    expect(handle(weeks, makeInput({ supplyDays: 1 })).verdict).toBe("UNKNOWN");
  });
});
