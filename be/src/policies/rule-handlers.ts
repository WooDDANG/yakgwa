import { concentrationHandler } from "./concentration.js";
import { countLimitHandler } from "./count-limit.js";
import { daysSupplyHandler } from "./days-supply.js";
import { quantityLimitHandler } from "./quantity-limit.js";
import type { RuleHandler } from "./rule-handler.js";
import { unconditionalHandlers } from "./unconditional.js";

/**
 * 판정 엔진이 지원하는 규칙 유형의 handler descriptor 목록.
 * 판정 엔진과 정책 원본 적재는 `ruleType`으로 여기서 handler를 찾고, 목록에 없는 규칙 유형은 적재하지 않는다.
 */
export const ruleHandlers: readonly RuleHandler[] = [
  ...unconditionalHandlers,
  quantityLimitHandler,
  concentrationHandler,
  daysSupplyHandler,
  countLimitHandler,
];

const handlersByType: ReadonlyMap<string, RuleHandler> = new Map(
  ruleHandlers.map((handler) => [handler.ruleType, handler])
);

/** `ruleType`의 handler. 지원하지 않는 규칙 유형이면 없다. */
export function ruleHandlerFor(ruleType: string): RuleHandler | undefined {
  return handlersByType.get(ruleType);
}
