import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/product_form_limit.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("PRODUCT_FORM_LIMIT", () => {
  const rule = makeRule({
    condition_type: "PRODUCT_FORM_LIMIT",
    product_form: "injection",
  });

  it("규칙의 제형이면 걸리고 다른 제형이면 걸리지 않는다", () => {
    expect(
      handle(rule, makeInput({ productForm: "Injection" })).triggered
    ).toBe(true);
    expect(handle(rule, makeInput({ productForm: "tablet" })).triggered).toBe(
      false
    );
  });

  it("제형을 모르면 UNKNOWN", () => {
    expect(handle(rule, makeInput()).verdict).toBe("UNKNOWN");
  });
});
