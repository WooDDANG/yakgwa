import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/concentration_max.ts";
import { makeInput, makeRule } from "../_helpers.ts";

const rule = makeRule({
  condition_type: "CONCENTRATION_MAX",
  value: 10,
  unit: "%",
});

describe("CONCENTRATION_MAX", () => {
  it("기준을 넘는 함량은 걸린다", () => {
    expect(handle(rule, makeInput({ concentrationPercent: 12 })).verdict).toBe(
      "APPROVAL_REQUIRED"
    );
  });

  it("기준과 같거나 낮은 함량은 걸리지 않는다", () => {
    const result = handle(rule, makeInput({ concentrationPercent: 10 }));
    expect(result.triggered).toBe(false);
    expect(result.verdict).toBe("NO_RESTRICTION_FOUND");
  });

  it("함량을 모르면 UNKNOWN", () => {
    expect(handle(rule, makeInput()).verdict).toBe("UNKNOWN");
  });

  it("규칙 값이 숫자가 아니면 UNKNOWN", () => {
    const broken = makeRule({
      condition_type: "CONCENTRATION_MAX",
      value: "열",
      unit: "%",
    });
    expect(handle(broken, makeInput({ concentrationPercent: 1 })).verdict).toBe(
      "UNKNOWN"
    );
  });
});
