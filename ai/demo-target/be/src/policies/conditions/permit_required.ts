/** PERMIT_REQUIRED: 양에 관계없이 사전 허가가 필요하다. */
import type { ConditionHandler } from "../types.ts";
import { outcome } from "./_util.ts";

export const handle: ConditionHandler = (rule) =>
  outcome(rule, true, "사전 허가가 필요한 성분");
