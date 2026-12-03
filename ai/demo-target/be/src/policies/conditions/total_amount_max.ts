/** TOTAL_AMOUNT_MAX: 가져가는 성분 총량이 기준을 넘으면 규칙의 판정. 질량은 mg로 맞춰 비교한다. */
import type { ConditionHandler } from "../types.ts";
import { numberValue, outcome, toMilligrams, unknown } from "./_util.ts";

export const handle: ConditionHandler = (rule, input) => {
  const limit = numberValue(rule);
  if (limit === null || rule.unit === null) {
    return unknown(rule, "규칙의 총량 기준을 읽을 수 없음");
  }
  if (input.totalAmount === undefined) {
    return unknown(rule, "가져가는 총량을 모름");
  }
  const amount = input.totalAmount;
  let carried: number | null = null;
  let allowed: number | null = null;
  if (amount.unit.toLowerCase() === rule.unit.toLowerCase()) {
    carried = amount.value;
    allowed = limit;
  } else {
    carried = toMilligrams(amount.value, amount.unit);
    allowed = toMilligrams(limit, rule.unit);
  }
  if (carried === null || allowed === null) {
    return unknown(rule, `단위를 비교할 수 없음(${amount.unit}, ${rule.unit})`);
  }
  const over = carried > allowed;
  const reason = over
    ? `총량 ${amount.value}${amount.unit}이 기준 ${limit}${rule.unit}을 넘음`
    : `총량 ${amount.value}${amount.unit}은 기준 ${limit}${rule.unit} 이하`;
  return outcome(rule, over, reason);
};
