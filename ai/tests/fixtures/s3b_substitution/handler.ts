/** DAILY_DOSE_STAY_MAX: 총량이 하루 최대 복용량(mg/day) × 공급 일수를 넘으면 규칙의 판정. */
import type { ConditionHandler } from "../types.ts";
import { numberValue, outcome, unknown, toMilligrams } from "./_util.ts";

export const handle: ConditionHandler = (rule, input) => {
  const limit = numberValue(rule);
  if (limit === null || rule.unit !== "mg/day") {
    return unknown(rule, "규칙의 하루 최대 복용량을 읽을 수 없음");
  }
  if (input.totalAmount === undefined) {
    return unknown(rule, "가져가는 성분 총량을 모름");
  }
  if (input.supplyDays === undefined) {
    return unknown(rule, "공급 일수를 모름");
  }
  const amountMg = toMilligrams(
    input.totalAmount.value,
    input.totalAmount.unit
  );
  if (amountMg === null) {
    return unknown(rule, "총량 단위를 mg로 바꿀 수 없음");
  }
  const allowedMg = limit * input.supplyDays;
  const over = amountMg > allowedMg;
  const reason = over
    ? `총량 ${amountMg}mg이 기준 ${allowedMg}mg을 넘음`
    : `총량 ${amountMg}mg은 기준 ${allowedMg}mg 이하`;
  return outcome(rule, over, reason);
};
