import { z } from "zod";
import { requiredProcedureTypes } from "../entity/assessment-result.js";
import { exceedStatuses } from "../entity/decision-status.js";
import type { RuleDecision, RuleParameterSource } from "./rule-decision.js";
import {
  defineRuleHandler,
  readHandlerParameters,
  ruleTargetTypes,
} from "./rule-handler.js";

/** 개수로 세는 단위의 기본값 */
export const defaultCountUnit = "개";

/**
 * 개수 상한 기준(`count_limit`): 적용 제형(`dosageForms`)의 품목을 표준 사이즈로 `maxCount`개 이내로
 * 들고 가면 제한이 없고, 넘으면 `onExceed`로 판정한다(예: 일본 외용제 1품목 24개).
 * 반입 수량을 개수로 읽으므로 수량의 단위가 `countUnit`(기본 `개`)이어야 한다.
 * 제형은 검토 품목 데이터(`medication.dosageForm`)와 글자 그대로 같아야 적용한다.
 */
export const countLimitParameters = z.strictObject({
  maxCount: z.number().int().positive(),
  dosageForms: z.array(z.string().min(1)).min(1),
  onExceed: z.enum(exceedStatuses),
  requiredProcedure: z.enum(requiredProcedureTypes).optional(),
  countUnit: z.string().min(1).optional(),
});

export const countLimitReasons = {
  unknownForm:
    "품목의 제형을 확인하지 못해 개수 상한 기준을 적용할 수 있는지 판단 보류합니다.",
  noQuantity: "반입 수량이 없어 개수를 확인할 수 없습니다.",
  noUnit: "반입 수량의 단위가 없어 개수를 확인할 수 없습니다.",
  unitMismatch: (unit: string) =>
    `반입 수량의 단위가 개수 단위(${unit})가 아니라 개수를 확인할 수 없습니다.`,
};

const unavailableQuantityReasons = (unit: string) => ({
  MISSING_QUANTITY: countLimitReasons.noQuantity,
  MISSING_UNIT: countLimitReasons.noUnit,
  // 줄마다 단위가 다르면 합칠 수 없다.
  MIXED_UNITS: countLimitReasons.unitMismatch(unit),
});

/** 판정할 수 있는 개수 상한 기준이면 파라미터를, 아니면 null을 돌려준다. */
export function countLimit(rule: RuleParameterSource) {
  return readHandlerParameters(countLimitHandler, rule);
}

const undetermined = (reason: string): RuleDecision => ({
  status: "UNKNOWN",
  reason,
});

/**
 * 개수 상한 handler. 적용 대상은 어느 유형이든 받는다.
 * 제형을 알고 적용 제형이 아니면 기준을 적용하지 않고(`appliesTo`), 제형을 모르면 판단 보류한다.
 */
export const countLimitHandler = defineRuleHandler({
  ruleType: "count_limit",
  description:
    "적용 제형(dosageForms)의 품목을 표준 사이즈로 maxCount개 이내로 휴대하면 제한이 없고, 넘으면 onExceed(반입 금지나 허가 필요)로 판정한다. 제형을 모르면 판단 보류한다.",
  parameterSchema: countLimitParameters,
  acceptedTargets: ruleTargetTypes,
  possibleInputs: ["medication.quantity", "medication.dosageForm"],
  // 제형을 모르는 품목(null·없음)은 적용 여부를 알 수 없으므로 평가해서 판단 보류한다.
  appliesTo: ({ dosageForms }, { dosageForm }) =>
    !dosageForm?.trim() || dosageForms.includes(dosageForm.trim()),
  evaluate: (limit, { data, request }) => {
    if (!request) return undefined;
    if (!data.dosageForm?.trim())
      return undetermined(countLimitReasons.unknownForm);
    const { quantity } = request;
    const unit = limit.countUnit ?? defaultCountUnit;
    if (quantity.status !== "KNOWN")
      return undetermined(unavailableQuantityReasons(unit)[quantity.status]);
    // 개수로 환산하지 않는다. 단위가 개수 단위가 아니면 개수를 알 수 없다.
    if (quantity.unit !== unit)
      return undetermined(countLimitReasons.unitMismatch(unit));
    const count = quantity.quantity;
    return count.gt(limit.maxCount)
      ? {
          status: limit.onExceed,
          requiredProcedure: limit.requiredProcedure,
          reason: `반입 수량은 ${count.toString()}${unit}로 기준 ${limit.maxCount}${unit}를 넘습니다.`,
        }
      : {
          status: "NO_RESTRICTION_FOUND",
          reason: `반입 수량은 ${count.toString()}${unit}로 기준 ${limit.maxCount}${unit} 이내입니다.`,
        };
  },
});
