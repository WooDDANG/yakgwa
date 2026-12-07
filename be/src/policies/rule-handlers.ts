import { daysSupplyHandler } from "./days-supply.js";
import type { RuleHandler } from "./rule-handler.js";

/**
 * handler descriptor로 옮긴 규칙 유형 목록. 판정 엔진은 `ruleType`으로 여기서 handler를 찾는다.
 * 나머지 규칙 유형은 #276에서 옮기며, 그동안 `assessment.ts`가 직접 판정한다.
 */
export const ruleHandlers: readonly RuleHandler[] = [daysSupplyHandler];

const handlersByType: ReadonlyMap<string, RuleHandler> = new Map(
  ruleHandlers.map((handler) => [handler.ruleType, handler])
);

/** `ruleType`의 handler. descriptor로 옮기지 않은 규칙 유형이면 없다. */
export function ruleHandlerFor(ruleType: string): RuleHandler | undefined {
  return handlersByType.get(ruleType);
}
