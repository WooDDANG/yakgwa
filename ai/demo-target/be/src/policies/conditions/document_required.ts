/** DOCUMENT_REQUIRED: 서류(value: 서류 종류)를 갖춰야 한다. 서류가 필요하다는 사실만 알린다. */
import type { ConditionHandler } from "../types.ts";
import { outcome } from "./_util.ts";

export const handle: ConditionHandler = (rule) => {
  const kind =
    typeof rule.value === "string" && rule.value !== ""
      ? rule.value
      : "공식 안내의 서류";
  return outcome(rule, true, `서류가 필요함: ${kind}`);
};
