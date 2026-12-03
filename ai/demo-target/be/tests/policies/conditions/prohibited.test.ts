import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/prohibited.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("PROHIBITED", () => {
  it("언제나 규칙의 판정(금지)에 걸린다", () => {
    const rule = makeRule({
      condition_type: "PROHIBITED",
      verdict_if_triggered: "PROHIBITED",
    });
    const result = handle(rule, makeInput());
    expect(result.triggered).toBe(true);
    expect(result.verdict).toBe("PROHIBITED");
  });
});
