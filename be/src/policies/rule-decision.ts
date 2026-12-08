import type { z } from "zod";
import type { AssessmentRule, FollowUpQuestion } from "../entity/assessment.js";
import type {
  IngredientDecision,
  RequiredProcedure,
} from "../entity/assessment-result.js";
import type { DecisionStatus } from "../entity/decision-status.js";

/** handler가 기준 하나를 평가한 판정 결과 */
export type RuleDecision = {
  status: DecisionStatus;
  reason: string;
  requiredProcedure?: RequiredProcedure["type"];
  /** 이 기준이 본인 1일 복용량을 물어야 할 때만 있다. 같은 질문의 기준 ID는 판정 엔진이 묶는다. */
  question?: Omit<FollowUpQuestion, "ruleIds">;
  /** 성분을 합산해 비교하는 기준(수량 상한)의 대상 성분별 판정 */
  ingredientDecisions?: IngredientDecision[];
};

/** 파라미터를 읽는 데 필요한 기준의 필드. 판정을 마친 기준(AssessedRule)도 넘길 수 있다. */
export type RuleParameterSource = Pick<
  AssessmentRule,
  "type" | "targetType" | "evidence" | "parameters"
>;

/** 공식 근거가 있고 파라미터가 스키마에 맞으면 검증한 파라미터를, 아니면 null을 돌려준다. */
export function validRuleParameters<Schema extends z.ZodType>(
  rule: RuleParameterSource,
  schema: Schema
): z.output<Schema> | null {
  if (!rule.evidence.length) return null;
  const parsed = schema.safeParse(rule.parameters);
  return parsed.success ? parsed.data : null;
}

/** 근거가 없거나 파라미터가 틀려 기준을 적용할 수 없을 때의 이유 */
export const insufficientRuleReason =
  "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.";

/** 판정 상태별 기본 이유. 기준이 따로 이유를 만들지 않을 때 쓴다. */
export const statusReasons: Record<DecisionStatus, string> = {
  PROHIBITED: "적용 기준에 따라 반입이 금지됩니다.",
  UNKNOWN: insufficientRuleReason,
  APPROVAL_REQUIRED: "적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.",
  NO_RESTRICTION_FOUND: "확인한 기준 범위에서 추가 제한을 찾지 못했습니다.",
};
