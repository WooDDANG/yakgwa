import type { z } from "zod";
import type { AssessmentRule, FollowUpQuestion } from "../entity/assessment.js";
import type { DecisionStatus } from "../entity/decision-status.js";

/** 입력값으로 판정하는 기준(며칠분, 함유 비율)의 판정 결과 */
export type RuleDecision = {
  status: DecisionStatus;
  reason: string;
  /** 이 기준이 본인 1일 복용량을 물어야 할 때만 있다. 같은 질문의 기준 ID는 판정 엔진이 묶는다. */
  question?: Omit<FollowUpQuestion, "ruleIds">;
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

/**
 * 판정할 수 있는 기준이면 검증한 파라미터를, 아니면 null을 돌려준다.
 * 규칙 유형이 다르거나, 추가 조건(예: 대상 유형)이 맞지 않거나, 공식 근거가 없거나,
 * 파라미터가 스키마에 맞지 않으면 판정할 수 없다.
 */
export function readRuleParameters<Schema extends z.ZodType>(
  rule: RuleParameterSource,
  type: string,
  schema: Schema,
  accepts: (rule: RuleParameterSource) => boolean = () => true
): z.output<Schema> | null {
  if (rule.type !== type || !accepts(rule)) return null;
  return validRuleParameters(rule, schema);
}

/** 근거가 없거나 파라미터가 틀려 기준을 적용할 수 없을 때의 이유 */
export const insufficientRuleReason =
  "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.";
