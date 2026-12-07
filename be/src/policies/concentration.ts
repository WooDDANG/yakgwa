import { Decimal } from "decimal.js";
import { z } from "zod";
import type { AssessmentData } from "../entity/assessment.js";
import { insufficientRuleReason, type RuleDecision } from "./rule-decision.js";

/**
 * 함유 비율 기준(`concentration_limit`): 대상 성분의 함유 비율(%) 합계가 `maximum`을 넘으면 `onExceed`,
 * 이하면 제한 미발견이다. 비율은 검토 품목 데이터의 `percentage`를 쓴다(#177).
 * 법령이 한 호에 묶은 성분(예: 에페드린·슈도에페드린 "…として10%以下")은 합쳐서 비교하므로,
 * 따로 비교할 성분은 규정을 나눈다.
 */
export const concentrationParameters = z.strictObject({
  maximum: z.number().positive().max(100),
  onExceed: z.enum(["PROHIBITED", "APPROVAL_REQUIRED"]),
});

type Rule = AssessmentData["rules"][number];

/** 판정할 수 있는 함유 비율 기준이면 파라미터를, 아니면(근거 없음·형식 오류) null을 돌려준다. */
export function concentrationLimit(rule: Rule) {
  if (rule.type !== "concentration_limit" || !rule.evidence.length) return null;
  const parsed = concentrationParameters.safeParse(rule.parameters);
  return parsed.success ? parsed.data : null;
}

export function evaluateConcentration(
  rule: Rule,
  data: AssessmentData
): RuleDecision {
  const limit = concentrationLimit(rule);
  if (!limit) return { status: "UNKNOWN", reason: insufficientRuleReason };
  const { maximum, onExceed } = limit;
  const targeted = data.ingredients.filter(({ ingredientId }) =>
    rule.targetIngredientIds.includes(ingredientId)
  );
  const known = targeted.filter(({ percentage }) => percentage != null);
  const total = known.reduce(
    (sum, { percentage }) => sum.plus(percentage!),
    new Decimal(0)
  );
  const names = targeted.map(({ whoInn }) => whoInn).join("·");
  const shown = total.toString();
  // 확인된 비율만으로 이미 넘으면 초과다. 아니면 모르는 비율이 있을 때 판단 보류다.
  if (total.gt(maximum)) {
    return {
      status: onExceed,
      reason: `${names} 함유 비율 ${shown}%가 기준 ${maximum}%를 넘습니다.`,
    };
  }
  if (!targeted.length || known.length < targeted.length) {
    return {
      status: "UNKNOWN",
      reason: `${names}의 함유 비율을 확인하지 못해 기준 ${maximum}%와 비교할 수 없습니다.`,
    };
  }
  return {
    status: "NO_RESTRICTION_FOUND",
    reason: `${names} 함유 비율 ${shown}%는 기준 ${maximum}% 이하입니다.`,
  };
}
