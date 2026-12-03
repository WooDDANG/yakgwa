/** 판단 엔진: 입력에 맞는 규칙을 고르고 조건 처리기의 결과를 모은다(순수 함수, LLM 없음). */
import { HANDLERS } from "./registry.ts";
import type {
  Decision,
  Policy,
  PolicyInput,
  PolicyRule,
  RuleResult,
  Verdict,
} from "./types.ts";

/** 엄격한 순서(앞일수록 우선) */
export const VERDICT_ORDER: readonly Verdict[] = [
  "PROHIBITED",
  "UNKNOWN",
  "APPROVAL_REQUIRED",
  "NO_RESTRICTION_FOUND",
];

/** 별칭을 기준 성분명(INN)으로 바꾼다 */
export function canonicalInn(
  name: string,
  aliases: Record<string, string[]>
): string {
  const key = name.trim().toLowerCase();
  for (const [inn, names] of Object.entries(aliases)) {
    if (inn === key || names.some((alias) => alias.toLowerCase() === key)) {
      return inn;
    }
  }
  return key;
}

/** 여행일에 유효하고 이 입력(나라·방향·성분)에 해당하는 규칙인가 */
export function applies(
  rule: PolicyRule,
  input: PolicyInput,
  inn: string
): boolean {
  if (rule.country !== input.country || rule.direction !== input.direction) {
    return false;
  }
  if (
    rule.ingredient_inn !== "*" &&
    rule.ingredient_inn.toLowerCase() !== inn
  ) {
    return false;
  }
  if (rule.effective_from !== null && input.travelDate < rule.effective_from) {
    return false;
  }
  return (
    rule.effective_until === null || input.travelDate <= rule.effective_until
  );
}

/** 규칙 하나를 처리기로 판단한다. 엔진이 모르는 조건 유형은 UNKNOWN(판단 보류)이다. */
export function evaluateRule(rule: PolicyRule, input: PolicyInput): RuleResult {
  const handler = HANDLERS[rule.condition_type];
  if (handler === undefined) {
    return {
      ruleId: rule.rule_id,
      conditionType: rule.condition_type,
      triggered: true,
      verdict: "UNKNOWN",
      reason: `엔진이 처리하지 못하는 조건 유형: ${rule.condition_type}`,
    };
  }
  return handler(rule, input);
}

/** 정책이 이 입력의 나라·방향을 다루는가. 다루지 않으면 '제한 미발견'이라고 말할 근거가 없다. */
export function covers(policy: Policy, input: PolicyInput): boolean {
  return policy.rules.some(
    (rule) =>
      rule.country === input.country && rule.direction === input.direction
  );
}

export function decide(input: PolicyInput, policy: Policy): Decision {
  if (!covers(policy, input)) {
    const direction = input.direction === "IMPORT" ? "반입" : "반출";
    return {
      verdict: "UNKNOWN",
      results: [
        {
          ruleId: "SCOPE",
          conditionType: "SCOPE",
          triggered: true,
          verdict: "UNKNOWN",
          reason: `이 정책은 ${input.country} ${direction}을 다루지 않는다`,
        },
      ],
    };
  }
  const inn = canonicalInn(input.ingredientInn, policy.ingredient_aliases);
  const normalized = { ...input, ingredientInn: inn };
  const results = policy.rules
    .filter((rule) => applies(rule, normalized, inn))
    .map((rule) => evaluateRule(rule, normalized));
  const triggered = new Set(
    results.filter((r) => r.triggered).map((r) => r.verdict)
  );
  const verdict =
    VERDICT_ORDER.find((v) => triggered.has(v)) ?? "NO_RESTRICTION_FOUND";
  return { verdict, results };
}
