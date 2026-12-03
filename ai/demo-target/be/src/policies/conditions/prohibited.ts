/** PROHIBITED: 이 성분은 들여오거나 가져갈 수 없다. */
import type { ConditionHandler } from "../types.ts";
import { outcome } from "./_util.ts";

export const handle: ConditionHandler = (rule) =>
  outcome(rule, true, "반입·반출 금지 성분");
