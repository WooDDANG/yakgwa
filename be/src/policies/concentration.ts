import { Decimal } from "decimal.js";
import { z } from "zod";
import type { AssessmentData } from "../entity/assessment.js";
import type { DecisionStatus } from "../entity/decision-status.js";

/**
 * 함량 비율 기준(`concentration_limit`): 대상 성분의 함량 비율(%)이 `maximum`을 넘으면 `onExceed`,
 * 이하면 제한 미발견, 비율을 모르면 판단 보류다. 비율은 검토 품목 데이터의 `percentage`를 쓴다(#177).
 */
export const concentrationParameters = z.strictObject({
  maximum: z.number().positive().max(100),
  onExceed: z.enum(["PROHIBITED", "APPROVAL_REQUIRED"]),
});

type Rule = AssessmentData["rules"][number];

export type ConcentrationDecision = { status: DecisionStatus; reason: string };

/** 함량 비율 기준이면 판정을, 아니면 null을 돌려준다. 근거나 파라미터가 틀리면 판단 보류다. */
export function evaluateConcentration(
  rule: Rule,
  data: AssessmentData
): ConcentrationDecision | null {
  if (rule.type !== "concentration_limit") return null;
  const parsed = concentrationParameters.safeParse(rule.parameters);
  if (!rule.evidence.length || !parsed.success) {
    return {
      status: "UNKNOWN",
      reason: "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.",
    };
  }
  const { maximum, onExceed } = parsed.data;
  const decisions = data.ingredients
    .filter(({ ingredientId }) =>
      rule.targetIngredientIds.includes(ingredientId)
    )
    .map(({ whoInn, percentage }): ConcentrationDecision => {
      if (percentage === null || percentage === undefined) {
        return {
          status: "UNKNOWN",
          reason: `${whoInn}의 함량 비율을 확인하지 못해 기준 ${maximum}%와 비교할 수 없습니다.`,
        };
      }
      const shown = new Decimal(percentage).toString();
      return new Decimal(percentage).gt(maximum)
        ? {
            status: onExceed,
            reason: `${whoInn} 함량 비율 ${shown}%가 기준 ${maximum}%를 넘습니다.`,
          }
        : {
            status: "NO_RESTRICTION_FOUND",
            reason: `${whoInn} 함량 비율 ${shown}%는 기준 ${maximum}% 이하입니다.`,
          };
    });
  // 한 성분이라도 넘으면 초과, 아니면 비율을 모르는 성분이 있을 때 판단 보류다.
  return (
    decisions.find(({ status }) => status === onExceed) ??
    decisions.find(({ status }) => status === "UNKNOWN") ??
    decisions[0] ?? {
      status: "UNKNOWN",
      reason: "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.",
    }
  );
}
