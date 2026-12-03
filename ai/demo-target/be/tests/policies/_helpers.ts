/** 시험용 규칙·입력을 만든다(바꿀 필드만 넘긴다). */
import type { PolicyInput, PolicyRule } from "../../src/policies/types.ts";

export function makeRule(overrides: Partial<PolicyRule> = {}): PolicyRule {
  return {
    rule_id: "TEST-RULE",
    country: "JP",
    direction: "IMPORT",
    ingredient_inn: "testinn",
    condition_type: "PERMIT_REQUIRED",
    value: null,
    unit: null,
    product_form: null,
    verdict_if_triggered: "APPROVAL_REQUIRED",
    effective_from: null,
    effective_until: null,
    source_id: "test",
    source_url: "https://example.test/rule",
    source_quote: "test",
    ...overrides,
  };
}

export function makeInput(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    country: "JP",
    direction: "IMPORT",
    ingredientInn: "testinn",
    travelDate: "2026-12-20",
    ...overrides,
  };
}
