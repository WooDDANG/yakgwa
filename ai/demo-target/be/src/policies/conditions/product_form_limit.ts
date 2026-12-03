/** PRODUCT_FORM_LIMIT: 규칙이 정한 제형(예: 주사제)이면 규칙의 판정. */
import type { ConditionHandler } from "../types.ts";
import { outcome, unknown } from "./_util.ts";

export const handle: ConditionHandler = (rule, input) => {
  if (rule.product_form === null) {
    return unknown(rule, "규칙에 제형이 없음");
  }
  if (input.productForm === undefined) {
    return unknown(rule, "제품의 제형을 모름");
  }
  const same =
    input.productForm.toLowerCase() === rule.product_form.toLowerCase();
  const reason = same
    ? `제한된 제형(${rule.product_form})`
    : `제한된 제형이 아님(${input.productForm})`;
  return outcome(rule, same, reason);
};
