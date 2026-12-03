/** CONCENTRATION_MAX: 제품의 성분 함량(%)이 기준을 넘으면 규칙의 판정. 기준 이하 제품은 걸리지 않는다. */
import type { ConditionHandler } from "../types.ts";
import { numberValue, outcome, unknown } from "./_util.ts";

export const handle: ConditionHandler = (rule, input) => {
  const limit = numberValue(rule);
  if (limit === null || rule.unit !== "%") {
    return unknown(rule, "규칙의 함량 기준을 읽을 수 없음");
  }
  if (input.concentrationPercent === undefined) {
    return unknown(rule, "제품의 함량을 모름");
  }
  const over = input.concentrationPercent > limit;
  const reason = over
    ? `함량 ${input.concentrationPercent}%가 기준 ${limit}%를 넘음`
    : `함량 ${input.concentrationPercent}%는 기준 ${limit}% 이하`;
  return outcome(rule, over, reason);
};
