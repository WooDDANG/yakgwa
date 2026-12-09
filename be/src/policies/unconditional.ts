import { z } from "zod";
import { requiredProcedureTypes } from "../entity/assessment-result.js";
import type { DecisionStatus } from "../entity/decision-status.js";
import { statusReasons } from "./rule-decision.js";
import {
  defineRuleHandler,
  ruleTargetTypes,
  type RuleHandler,
} from "./rule-handler.js";

const noParameters = z.strictObject({});

/** 승인 필요 규칙은 어떤 절차로 승인을 받는지(필요 절차, ADR-0013)를 선언할 수 있다. */
const approvalParameters = z.strictObject({
  requiredProcedure: z.enum(requiredProcedureTypes).optional(),
});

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
    possibleInputs: [],
    evaluate: () => ({ status, reason: statusReasons[status] }),
  });
}

const approvalRequiredHandler = defineRuleHandler({
  ruleType: "approval_required",
  description:
    "대상 의약품이나 성분을 반입하려면 사전 허가나 승인을 받아야 한다. requiredProcedure로 받아야 할 절차(마약 휴대 수입허가 등)를 선언할 수 있다.",
  parameterSchema: approvalParameters,
  acceptedTargets: ruleTargetTypes,
  possibleInputs: [],
  evaluate: ({ requiredProcedure }) => ({
    status: "APPROVAL_REQUIRED",
    reason: statusReasons.APPROVAL_REQUIRED,
    requiredProcedure,
  }),
});

export const unconditionalHandlers = [
  unconditionalHandler(
    "prohibited",
    "PROHIBITED",
    "대상 의약품이나 성분은 양과 관계없이 반입 금지다."
  ),
  approvalRequiredHandler,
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
