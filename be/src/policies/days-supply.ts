import { Decimal } from "decimal.js";
import { z } from "zod";
import type {
  AssessmentData,
  AssessmentMedication,
  FollowUpAnswer,
} from "../entity/assessment.js";
import type { DecisionStatus } from "../entity/decision-status.js";

/**
 * 며칠분 기준(`days_supply_limit`): 반입 수량 ÷ 1일 복용량이 `maxDays`를 넘으면 `onExceed`로 판정한다.
 * 1일 복용량은 허가 1일 최대 복용량(`APPROVED_MAX`)이나 여행자의 본인 1일 복용량(`TRAVELER`)을 쓰고,
 * 후자는 추가 질문으로 받는다(ADR-0008).
 */
export const daysSupplyParameters = z.strictObject({
  maxDays: z.number().int().positive(),
  doseSource: z.enum(["APPROVED_MAX", "TRAVELER"]),
  onExceed: z.enum(["PROHIBITED", "APPROVAL_REQUIRED"]),
});

export const travelerDailyDose = "TRAVELER_DAILY_DOSE";

/** 추가 질문 ID는 질문 종류와 품목으로 정해진다. 정책 버전이 바뀌어도 같다. */
export function travelerDoseQuestionId(medicationId: string) {
  return `${travelerDailyDose}:${medicationId}`;
}

export const daysSupplyReasons = {
  insufficient: "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.",
  awaitingAnswer: "본인 1일 복용량에 답하면 며칠분을 확인할 수 있습니다.",
  dontKnow: "본인 1일 복용량을 알 수 없어 며칠분 기준을 판단 보류합니다.",
  noQuantity: "반입 수량이 없어 며칠분을 계산할 수 없습니다.",
  noApprovedMax: "허가 1일 최대 복용량을 확인하지 못했습니다.",
  unitMismatch:
    "반입 수량과 1일 복용량의 단위가 달라 며칠분을 계산할 수 없습니다.",
};

export type FollowUpQuestionState =
  "AWAITING_ANSWER" | "ANSWERED" | "DONT_KNOW";

export type DaysSupplyDecision = {
  status: DecisionStatus;
  reason: string;
  /** 이 기준이 본인 1일 복용량을 물어야 할 때만 있다. */
  question?: {
    questionId: string;
    medicationId: string;
    unit: string;
    state: FollowUpQuestionState;
  };
};

type Rule = AssessmentData["rules"][number];

/** 판정할 수 있는 며칠분 기준이면 파라미터를, 아니면(근거 없음·형식 오류) null을 돌려준다. */
export function daysSupplyLimit(rule: Rule) {
  if (rule.type !== "days_supply_limit" || !rule.evidence.length) return null;
  const parsed = daysSupplyParameters.safeParse(rule.parameters);
  return parsed.success ? parsed.data : null;
}

const unknown = (reason: string): DaysSupplyDecision => ({
  status: "UNKNOWN",
  reason,
});

export function evaluateDaysSupply(
  rule: Rule,
  data: AssessmentData,
  input: AssessmentMedication,
  answers: ReadonlyMap<string, FollowUpAnswer>
): DaysSupplyDecision {
  const limit = daysSupplyLimit(rule);
  if (!limit) return unknown(daysSupplyReasons.insufficient);
  const { maxDays, doseSource, onExceed } = limit;
  // 수량은 기본 입력이라 추가 질문으로 묻지 않는다.
  if (input.quantity === undefined) {
    return unknown(daysSupplyReasons.noQuantity);
  }
  if (!input.unit) return unknown(daysSupplyReasons.unitMismatch);

  let dose: { amount: Decimal; unit: string };
  let question: DaysSupplyDecision["question"];
  if (doseSource === "APPROVED_MAX") {
    // 규정이 허가 용법·용량을 쓰라고 하므로 여행자 답으로 대신하지 않는다.
    if (!data.maxDaily) return unknown(daysSupplyReasons.noApprovedMax);
    dose = {
      amount: new Decimal(data.maxDaily.quantity),
      unit: data.maxDaily.unit,
    };
  } else {
    const base = {
      questionId: travelerDoseQuestionId(input.medicationId),
      medicationId: input.medicationId,
      unit: input.unit,
    };
    const answer = answers.get(base.questionId);
    if (!answer) {
      return {
        ...unknown(daysSupplyReasons.awaitingAnswer),
        question: { ...base, state: "AWAITING_ANSWER" },
      };
    }
    if ("dontKnow" in answer) {
      return {
        ...unknown(daysSupplyReasons.dontKnow),
        question: { ...base, state: "DONT_KNOW" },
      };
    }
    question = { ...base, state: "ANSWERED" };
    dose = { amount: new Decimal(answer.value.amount), unit: input.unit };
  }
  // 확인되지 않은 단위 환산은 하지 않는다(성분 합산과 같은 원칙).
  if (dose.unit !== input.unit || dose.amount.lte(0)) {
    return { ...unknown(daysSupplyReasons.unitMismatch), question };
  }

  const days = new Decimal(input.quantity).div(dose.amount);
  // 표시값이 기준을 넘는지와 어긋나지 않도록 소수 첫째 자리에서 올린다.
  const shown = days.toDecimalPlaces(1, Decimal.ROUND_UP).toString();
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
