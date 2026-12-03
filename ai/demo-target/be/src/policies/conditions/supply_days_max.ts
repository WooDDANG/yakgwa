/** SUPPLY_DAYS_MAX: 가져가는 양이 기준 일수(days, 1개월은 30일로 본다)를 넘으면 규칙의 판정. */
import type { ConditionHandler } from "../types.ts";
import { numberValue, outcome, unknown } from "./_util.ts";

const DAYS_PER_UNIT: Record<string, number> = { days: 1, months: 30 };

export const handle: ConditionHandler = (rule, input) => {
  const limit = numberValue(rule);
  const perUnit = rule.unit === null ? undefined : DAYS_PER_UNIT[rule.unit];
  if (limit === null || perUnit === undefined) {
    return unknown(rule, "규칙의 일수 기준을 읽을 수 없음");
  }
  if (input.supplyDays === undefined) {
    return unknown(rule, "며칠분을 가져가는지 모름");
  }
  const allowedDays = limit * perUnit;
  const over = input.supplyDays > allowedDays;
  const reason = over
    ? `${input.supplyDays}일분이 기준 ${allowedDays}일분을 넘음`
    : `${input.supplyDays}일분은 기준 ${allowedDays}일분 이하`;
  return outcome(rule, over, reason);
};
