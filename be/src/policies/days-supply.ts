import { Decimal } from "decimal.js";
import { z } from "zod";
import {
  travelerDailyDoseKind,
  type AssessmentData,
  type AssessmentSelection,
  type FollowUpQuestion,
} from "../entity/assessment.js";
import { exceedStatuses } from "../entity/decision-status.js";
import {
  insufficientRuleReason,
  type RuleDecision,
  type RuleParameterSource,
} from "./rule-decision.js";
import {
  defineRuleHandler,
  readHandlerParameters,
  ruleTargetTypes,
  type RuleInput,
} from "./rule-handler.js";

/**
 * 며칠분 기준(`days_supply_limit`): 반입 수량 ÷ 1일 복용량이 `maxDays`를 넘으면 `onExceed`로 판정한다.
 * 1일 복용량은 허가 1일 최대 복용량(`APPROVED_MAX`)이나 여행자의 본인 1일 복용량(`TRAVELER`)을 쓰고,
 * 후자는 추가 질문으로 받는다(ADR-0008).
 */
export const daysSupplyParameters = z.strictObject({
  maxDays: z.number().int().positive(),
  doseSource: z.enum(["APPROVED_MAX", "TRAVELER"]),
  onExceed: z.enum(exceedStatuses),
});

/** 추가 질문 ID는 질문 종류와 품목으로 정해진다. 정책 버전이 바뀌어도 같다. */
export function travelerDoseQuestionId(medicationId: string) {
  return `${travelerDailyDoseKind}:${medicationId}`;
}

export const daysSupplyReasons = {
  insufficient: insufficientRuleReason,
  awaitingAnswer: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
  dontKnow: "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다.",
  noQuantity: "반입 수량이 없어 며칠분을 계산할 수 없습니다.",
  noUnit: "반입 수량의 단위가 없어 며칠분을 계산할 수 없습니다.",
  noApprovedMax: "허가 1일 최대 복용량을 확인하지 못했습니다.",
  unitMismatch:
    "반입 수량과 1일 복용량의 단위가 달라 며칠분을 계산할 수 없습니다.",
};

/** 한 품목의 반입 수량. 같은 품목을 여러 줄로 담았으면 합친다. */
export type MedicationQuantity =
  | { status: "MISSING_QUANTITY" | "MISSING_UNIT" | "MIXED_UNITS" }
  | { status: "KNOWN"; quantity: Decimal; unit: string };

/**
 * 품목별 반입 수량을 합친다. 줄을 나눠 담아 며칠분 기준을 피하지 못하도록,
 * 수량이나 단위가 빠진 줄이 있거나 단위가 섞이면 합계를 확인하지 못한 것으로 둔다.
 */
export function medicationQuantities(selection: AssessmentSelection[]) {
  const lines = new Map<string, AssessmentSelection["input"][]>();
  for (const { input } of selection) {
    lines.set(input.medicationId, [
      ...(lines.get(input.medicationId) ?? []),
      input,
    ]);
  }
  return new Map(
    [...lines].map(([medicationId, items]): [string, MedicationQuantity] => {
      if (items.some(({ quantity }) => quantity === undefined))
        return [medicationId, { status: "MISSING_QUANTITY" }];
      if (items.some(({ unit }) => !unit))
        return [medicationId, { status: "MISSING_UNIT" }];
      const units = new Set(items.map(({ unit }) => unit!));
      if (units.size > 1) return [medicationId, { status: "MIXED_UNITS" }];
      return [
        medicationId,
        {
          status: "KNOWN",
          quantity: items.reduce(
            (sum, { quantity }) => sum.plus(quantity!),
            new Decimal(0)
          ),
          unit: [...units][0],
        },
      ];
    })
  );
}

export type DaysSupplyDecision = RuleDecision;

/** 판정할 수 있는 며칠분 기준이면 파라미터를, 아니면(근거 없음·형식 오류) null을 돌려준다. */
export function daysSupplyLimit(rule: RuleParameterSource) {
  return readHandlerParameters(daysSupplyHandler, rule);
}

const undetermined = (
  reason: string,
  question?: DaysSupplyDecision["question"]
): DaysSupplyDecision => ({ status: "UNKNOWN", reason, question });

const unavailableQuantityReasons = {
  MISSING_QUANTITY: daysSupplyReasons.noQuantity,
  MISSING_UNIT: daysSupplyReasons.noUnit,
  MIXED_UNITS: daysSupplyReasons.unitMismatch,
};

function evaluateDaysSupply(
  limit: z.output<typeof daysSupplyParameters>,
  data: AssessmentData,
  { medicationId, quantity, answers }: RuleInput
): DaysSupplyDecision {
  // 수량은 기본 입력이라 추가 질문으로 묻지 않는다.
  if (quantity.status !== "KNOWN") {
    return undetermined(unavailableQuantityReasons[quantity.status]);
  }

  let dose: { amount: Decimal; unit: string };
  let question: DaysSupplyDecision["question"];
  if (limit.doseSource === "APPROVED_MAX") {
    // 규정이 허가 용법·용량을 쓰라고 하므로 여행자 답으로 대신하지 않는다.
    const approved = data.maxDaily && new Decimal(data.maxDaily.quantity);
    if (!data.maxDaily || !approved?.gt(0)) {
      return undetermined(daysSupplyReasons.noApprovedMax);
    }
    dose = { amount: approved, unit: data.maxDaily.unit };
  } else {
    const questionId = travelerDoseQuestionId(medicationId);
    const asked = (
      state: FollowUpQuestion["state"]
    ): Omit<FollowUpQuestion, "ruleIds"> => ({
      questionId,
      kind: travelerDailyDoseKind,
      medicationId,
      unit: quantity.unit,
      state,
      prompt: `${data.productName}을(를) 하루에 몇 ${quantity.unit}씩 복용하나요?`,
    });
    const answer = answers.get(questionId);
    if (!answer) {
      return undetermined(
        daysSupplyReasons.awaitingAnswer,
        asked("AWAITING_ANSWER")
      );
    }
    if ("dontKnow" in answer) {
      return undetermined(daysSupplyReasons.dontKnow, asked("DONT_KNOW"));
    }
    question = asked("ANSWERED");
    // 질문은 반입 수량의 단위로 묻는다.
    dose = { amount: new Decimal(answer.value.amount), unit: quantity.unit };
  }
  // 확인되지 않은 단위 환산은 하지 않는다(성분 합산과 같은 원칙).
  if (dose.unit !== quantity.unit) {
    return undetermined(daysSupplyReasons.unitMismatch, question);
  }

  const days = quantity.quantity.div(dose.amount);
  // 표시값이 기준을 넘는지와 어긋나지 않도록 소수 첫째 자리에서 올린다.
  const shown = days.toDecimalPlaces(1, Decimal.ROUND_UP).toString();
  const { maxDays, onExceed } = limit;
  return days.gt(maxDays)
    ? {
        status: onExceed,
        reason: `반입 수량은 ${shown}일분으로 기준 ${maxDays}일분을 넘습니다.`,
        question,
      }
    : {
        status: "NO_RESTRICTION_FOUND",
        reason: `반입 수량은 ${shown}일분으로 기준 ${maxDays}일분 이내입니다.`,
        question,
      };
}

/**
 * 며칠분 기준 handler. 적용 대상은 어느 유형이든 받는다(일본은 목적지 분류로 나눈다, #175).
 * 필요 입력은 반입 수량과, `doseSource`에 따라 허가 1일 최대 복용량 또는 본인 1일 복용량이다.
 */
export const daysSupplyHandler = defineRuleHandler({
  ruleType: "days_supply_limit",
  description:
    "반입 수량이 며칠분인지(반입 수량 ÷ 1일 복용량) 보고 maxDays를 넘으면 onExceed(반입 금지나 허가 필요)로 판정한다.",
  parameterSchema: daysSupplyParameters,
  acceptedTargets: ruleTargetTypes,
  requiredInputs: ({ doseSource }) => [
    { source: "BASIC", field: "quantity" },
    doseSource === "APPROVED_MAX"
      ? { source: "MEDICATION_DATA", field: "maxDaily" }
      : { source: "FOLLOW_UP", kind: travelerDailyDoseKind },
  ],
  possibleInputs: [
    { source: "BASIC", field: "quantity" },
    { source: "MEDICATION_DATA", field: "maxDaily" },
    { source: "FOLLOW_UP", kind: travelerDailyDoseKind },
  ],
  // 반입 수량이 없는 의약품 상세에서는 평가하지 않는다.
  evaluate: (limit, { data, request }) =>
    request && evaluateDaysSupply(limit, data, request),
});
