import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/daily_dose_stay_max.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("DAILY_DOSE_STAY_MAX", () => {
  const rule = makeRule({
    condition_type: "DAILY_DOSE_STAY_MAX",
    value: 10,
    unit: "mg/day",
  });

  it("총량이 기준을 넘으면 걸린다", () => {
    const result = handle(
      rule,
      makeInput({
        totalAmount: { value: 31, unit: "mg" },
        supplyDays: 3,
      })
    );
    expect(result.triggered).toBe(true);
    expect(result.verdict).toBe("APPROVAL_REQUIRED");
  });

  it("총량이 기준 이하이면 걸리지 않는다", () => {
    const result = handle(
      rule,
      makeInput({
        totalAmount: { value: 29, unit: "mg" },
        supplyDays: 3,
      })
    );
    expect(result.triggered).toBe(false);
    expect(result.verdict).toBe("NO_RESTRICTION_FOUND");
  });

  it("정확히 기준과 같으면 걸리지 않는다(경계)", () => {
    const result = handle(
      rule,
      makeInput({
        totalAmount: { value: 30, unit: "mg" },
        supplyDays: 3,
      })
    );
    expect(result.triggered).toBe(false);
  });

  it("입력이 부족하면 UNKNOWN", () => {
    expect(handle(rule, makeInput()).verdict).toBe("UNKNOWN");
    expect(
      handle(rule, makeInput({ totalAmount: { value: 10, unit: "mg" } }))
        .verdict
    ).toBe("UNKNOWN");
    expect(handle(rule, makeInput({ supplyDays: 3 })).verdict).toBe("UNKNOWN");
  });
});
