import { z } from "zod";
import type { DecisionStatus } from "../entity/decision-status.js";
import { statusReasons } from "./rule-decision.js";
import {
  defineRuleHandler,
  ruleTargetTypes,
  type RuleHandler,
} from "./rule-handler.js";

const noParameters = z.strictObject({});

/** 입력 없이, 적용되기만 하면 정해진 판정을 내리는 규칙 유형의 handler. 적용 대상은 어느 유형이든 받는다. */
function unconditionalHandler(
  ruleType: string,
  status: DecisionStatus
): RuleHandler<typeof noParameters> {
  return defineRuleHandler({
    ruleType,
    parameterSchema: noParameters,
    acceptedTargets: ruleTargetTypes,
    requiredInputs: () => [],
    evaluate: () => ({ status, reason: statusReasons[status] }),
  });
}

export const unconditionalHandlers = [
  unconditionalHandler("prohibited", "PROHIBITED"),
  unconditionalHandler("approval_required", "APPROVAL_REQUIRED"),
  unconditionalHandler("no_restriction_found", "NO_RESTRICTION_FOUND"),
  // 공식 근거는 있지만 현재 입력으로 자동 확정할 수 없는 기준
  unconditionalHandler("requires_review", "UNKNOWN"),
];
