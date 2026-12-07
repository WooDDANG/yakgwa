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
  status: DecisionStatus,
  description: string
): RuleHandler<typeof noParameters> {
  return defineRuleHandler({
    ruleType,
    description,
    parameterSchema: noParameters,
    acceptedTargets: ruleTargetTypes,
    requiredInputs: () => [],
    possibleInputs: [],
    evaluate: () => ({ status, reason: statusReasons[status] }),
  });
}

export const unconditionalHandlers = [
  unconditionalHandler(
    "prohibited",
    "PROHIBITED",
    "대상 의약품이나 성분은 양과 관계없이 반입 금지다."
  ),
  unconditionalHandler(
    "approval_required",
    "APPROVAL_REQUIRED",
    "대상 의약품이나 성분을 반입하려면 사전 허가나 승인을 받아야 한다."
  ),
  unconditionalHandler(
    "no_restriction_found",
    "NO_RESTRICTION_FOUND",
    "확인한 공식 기준 범위에서 대상에 별도 반입 제한이 없다."
  ),
  // 공식 근거는 있지만 현재 입력으로 자동 확정할 수 없는 기준
  unconditionalHandler(
    "requires_review",
    "UNKNOWN",
    "공식 근거는 있지만 현재 입력으로 자동 확정할 수 없어 판단 보류로 둔다."
  ),
];
