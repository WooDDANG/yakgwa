import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/permit_required.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("PERMIT_REQUIRED", () => {
  it("양에 관계없이 승인 필요", () => {
    const rule = makeRule({ condition_type: "PERMIT_REQUIRED" });
    const result = handle(
      rule,
      makeInput({ totalAmount: { value: 1, unit: "mg" } })
    );
    expect(result.triggered).toBe(true);
    expect(result.verdict).toBe("APPROVAL_REQUIRED");
  });
});
