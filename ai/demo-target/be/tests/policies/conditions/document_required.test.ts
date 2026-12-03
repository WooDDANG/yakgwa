import { describe, expect, it } from "vitest";
import { handle } from "../../../src/policies/conditions/document_required.ts";
import { makeInput, makeRule } from "../_helpers.ts";

describe("DOCUMENT_REQUIRED", () => {
  it("서류가 필요하다고 알리고 서류 종류를 이유에 적는다", () => {
    const rule = makeRule({
      condition_type: "DOCUMENT_REQUIRED",
      value: "prescription",
    });
    const result = handle(rule, makeInput());
    expect(result.verdict).toBe("APPROVAL_REQUIRED");
    expect(result.reason).toContain("prescription");
  });
});
