import { z } from "zod";
import {
  requiredProcedureTypes,
  type IngredientDecision,
} from "../entity/assessment-result.js";
import {
  decisionLabels,
  exceedStatuses,
  representativeStatus,
  type DecisionStatus,
} from "../entity/decision-status.js";
import { decimal } from "../entity/decimal.js";
import { subtotalForUnit } from "./ingredient-totals.js";
import { statusReasons, type RuleParameterSource } from "./rule-decision.js";
import { defineRuleHandler, readHandlerParameters } from "./rule-handler.js";

/**
 * 수량 상한 기준(`quantity_limit`): 대상 성분의 합산 함량이 `maximum`(`unit`)을 넘으면 `onExceed`로 판정한다.
 * 함량은 판정 요청의 품목 전체에서 성분별로 합산한 값(성분 합산)을 쓴다.
 */
export const quantityLimitParameters = z.strictObject({
  maximum: decimal,
  unit: z.string().min(1),
  onExceed: z.enum(exceedStatuses),
  requiredProcedure: z.enum(requiredProcedureTypes).optional(),
});

/** 판정할 수 있는 수량 상한 기준이면 파라미터를, 아니면(근거 없음·형식 오류·성분 대상 아님) null을 돌려준다. */
export function quantityLimit(rule: RuleParameterSource) {
  return readHandlerParameters(quantityLimitHandler, rule);
}

/**
 * 수량 상한 handler. 성분을 합산해 비교하므로 성분 대상(`INGREDIENTS`)만 받는다.
 * 대상 성분별 판정(성분 판정)을 만들고, 기준 판정은 그 대표 판정이다.
 */
export const quantityLimitHandler = defineRuleHandler({
  ruleType: "quantity_limit",
  description:
    "대상 성분의 합산 함량이 상한(maximum, unit)을 넘으면 onExceed(반입 금지나 허가 필요)로 판정한다.",
  parameterSchema: quantityLimitParameters,
  acceptedTargets: ["INGREDIENTS"],
  requiredInputs: () => ["medication.quantity", "ingredient.amount"],
  possibleInputs: ["medication.quantity", "ingredient.amount"],
  evaluate: (limit, { rule, data, ingredientTotals }) => {
    const targeted = new Set(
      data.ingredients
        .filter(({ ingredientId }) =>
          rule.targetIngredientIds.includes(ingredientId)
        )
        .map(({ whoInn }) => whoInn)
    );
    const ingredientDecisions = ingredientTotals
      .filter(({ whoInn }) => targeted.has(whoInn))
      .map((total): IngredientDecision => {
        const { amount, complete } = subtotalForUnit(
          total.contributions,
          limit.unit
        );
        let status: DecisionStatus = "UNKNOWN";
        if (amount?.gt(limit.maximum)) status = limit.onExceed;
        else if (amount !== null && complete) status = "NO_RESTRICTION_FOUND";
        return {
          ruleId: rule.id,
          whoInn: total.whoInn,
          status,
          displayLabel: decisionLabels[status],
          maximum: limit.maximum,
          unit: limit.unit,
          knownSubtotal: amount?.toString() ?? null,
          contributions: total.contributions,
        };
      });
    // 합산할 대상 성분이 없으면(예: 반입 수량이 없는 의약품 상세) 기본 판정(판단 보류)을 쓴다.
    if (!ingredientDecisions.length) return undefined;
    const status = representativeStatus(
      ingredientDecisions.map(({ status }) => status)
    );
    return {
      status,
      reason:
        status === "UNKNOWN"
          ? "대상 성분의 함량과 단위를 확인해야 휴대 총량을 기준과 비교할 수 있습니다."
          : statusReasons[status],
      ingredientDecisions,
      requiredProcedure: limit.requiredProcedure,
    };
  },
});
