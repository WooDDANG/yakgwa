import { z } from "zod";
import { assessmentDisclaimer } from "../entity/assessment.js";
import { isRegulationEffective } from "../entity/regulation.js";
import type {
  AssessmentData,
  AssessmentRule,
  AssessmentSelection,
  FollowUpAnswer,
  FollowUpQuestion,
} from "../entity/assessment.js";
import type {
  AssessedRule,
  AssessmentResult,
  IngredientDecision,
  IngredientTotal,
} from "../entity/assessment-result.js";
import {
  decisionLabels,
  representativeStatus,
  type DecisionStatus,
} from "../entity/decision-status.js";
import { subtotalForUnit, totalIngredients } from "./ingredient-totals.js";
import {
  daysSupplyParameters,
  evaluateDaysSupply,
  medicationQuantities,
  type MedicationQuantity,
} from "./days-supply.js";
import {
  concentrationParameters,
  evaluateConcentration,
} from "./concentration.js";
import type { RuleDecision } from "./rule-decision.js";

const limitParameters = z.strictObject({
  maximum: z.union([
    z.number().nonnegative(),
    z.string().regex(/^\d+(?:\.\d+)?$/),
  ]),
  unit: z.string().min(1),
  onExceed: z.enum(["PROHIBITED", "APPROVAL_REQUIRED"]),
});

const unconditionalStatuses: ReadonlyMap<string, DecisionStatus> = new Map([
  ["prohibited", "PROHIBITED"],
  ["approval_required", "APPROVAL_REQUIRED"],
  ["no_restriction_found", "NO_RESTRICTION_FOUND"],
  // 공식 근거는 있지만 현재 입력으로 자동 확정할 수 없는 기준
  ["requires_review", "UNKNOWN"],
]);

const noParameters = z.strictObject({});

/** 규칙 유형별 파라미터 스키마. 정책 원본 적재와 판정이 같은 정의를 쓴다. */
export const ruleParameterSchemas: ReadonlyMap<string, z.ZodType> = new Map<
  string,
  z.ZodType
>([
  ["quantity_limit", limitParameters],
  ["days_supply_limit", daysSupplyParameters],
  ["concentration_limit", concentrationParameters],
  ...[...unconditionalStatuses.keys()].map(
    (type) => [type, noParameters] as const
  ),
]);

const reasons: Record<DecisionStatus, string> = {
  PROHIBITED: "적용 기준에 따라 반입이 금지됩니다.",
  UNKNOWN: "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.",
  APPROVAL_REQUIRED: "적용 기준에 따라 사전 승인 또는 서류 확인이 필요합니다.",
  NO_RESTRICTION_FOUND: "확인한 기준 범위에서 추가 제한을 찾지 못했습니다.",
};
const actions: Record<DecisionStatus, string> = {
  PROHIBITED: "해당 의약품의 반입을 피하고 공식 안내를 확인하세요.",
  UNKNOWN: "출국 전에 관할 기관의 공식 안내를 확인하세요.",
  APPROVAL_REQUIRED: "출국 전에 필요한 서류와 신청 절차를 확인하세요.",
  NO_RESTRICTION_FOUND: "출국 전에 최신 공식 안내를 확인하세요.",
};

function applies(rule: AssessmentRule, data: AssessmentData) {
  if (!isRegulationEffective(rule, data.reviewedOn)) return false;
  switch (rule.targetType) {
    case "ALL":
      return true;
    case "MEDICATION_CLASS":
      return rule.targetMedicationClass === data.medicationClass;
    case "INGREDIENTS":
      return data.ingredients.some(({ ingredientId }) =>
        rule.targetIngredientIds.includes(ingredientId)
      );
    case "DESTINATION_CLASS":
      return rule.targetDestinationClass === data.destinationClass;
  }
}

export function quantityLimit(rule: AssessmentRule) {
  if (
    rule.type !== "quantity_limit" ||
    rule.targetType !== "INGREDIENTS" ||
    !rule.evidence.length
  )
    return null;
  const parsed = limitParameters.safeParse(rule.parameters);
  return parsed.success ? parsed.data : null;
}

function evaluateLimit(
  rule: AssessmentRule,
  data: AssessmentData,
  totals: IngredientTotal[]
): IngredientDecision[] {
  const limit = quantityLimit(rule);
  if (!limit) return [];
  const targeted = new Set(
    data.ingredients
      .filter(({ ingredientId }) =>
        rule.targetIngredientIds.includes(ingredientId)
      )
      .map(({ whoInn }) => whoInn)
  );
  return totals
    .filter(({ whoInn }) => targeted.has(whoInn))
    .map((total) => {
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
        maximum: String(limit.maximum),
        unit: limit.unit,
        knownSubtotal: amount?.toString() ?? null,
        contributions: total.contributions,
      };
    });
}

function unconditionalStatus(rule: AssessmentRule): DecisionStatus {
  if (!rule.evidence.length || !noParameters.safeParse(rule.parameters).success)
    return "UNKNOWN";
  return unconditionalStatuses.get(rule.type) ?? "UNKNOWN";
}

/** 판정 요청의 품목 반입 수량과 추가 질문의 답. 의약품 상세처럼 입력이 없으면 생략한다. */
export interface RuleInput {
  medicationId: string;
  quantity: MedicationQuantity;
  answers: ReadonlyMap<string, FollowUpAnswer>;
}

/** 기준 판정과 함께, 판정 엔진이 질문·성분 판정으로 묶을 중간 결과 */
export interface RuleEvaluation extends AssessedRule {
  ingredientDecisions: IngredientDecision[];
  question?: RuleDecision["question"];
}

export function assessMedicationRules(
  data: AssessmentData,
  totals: IngredientTotal[],
  input?: RuleInput
): RuleEvaluation[] {
  return data.rules
    .filter((rule) => applies(rule, data))
    .map(({ nextActions, ...rule }) => {
      const ingredientDecisions = evaluateLimit(rule, data, totals);
      let decision: RuleDecision | undefined;
      if (rule.type === "concentration_limit") {
        decision = evaluateConcentration(rule, data);
      } else if (rule.type === "days_supply_limit" && input) {
        decision = evaluateDaysSupply(
          rule,
          data,
          input.medicationId,
          input.quantity,
          input.answers
        );
      }
      const status =
        decision?.status ??
        (ingredientDecisions.length
          ? representativeStatus(
              ingredientDecisions.map(({ status }) => status)
            )
          : unconditionalStatus(rule));
      return {
        ...rule,
        ingredientDecisions,
        status,
        displayLabel: decisionLabels[status],
        reason: decision?.reason ?? reasons[status],
        nextAction: nextActions?.[status] ?? null,
        question: decision?.question,
      };
    });
}

/** 대표 판정을 만든 기준의 다음 행동. 그런 기준이 없으면 상태별 고정 문구다. */
function representativeNextAction(
  status: DecisionStatus,
  rules: { status: DecisionStatus; nextAction: string | null }[]
) {
  return (
    rules.find((rule) => rule.status === status && rule.nextAction)
      ?.nextAction ?? actions[status]
  );
}

export function medicationStatus(
  data: AssessmentData,
  rules: (Pick<AssessmentRule, "targetType" | "targetIngredientIds"> & {
    status: DecisionStatus;
  })[]
) {
  const status = representativeStatus(rules.map((rule) => rule.status));
  if (status !== "NO_RESTRICTION_FOUND") return status;
  const covered =
    data.ingredients.length > 0 &&
    data.ingredients.every(({ ingredientId }) =>
      rules.some(
        (rule) =>
          rule.targetType !== "INGREDIENTS" ||
          rule.targetIngredientIds.includes(ingredientId)
      )
    );
  return covered ? status : "UNKNOWN";
}

export function assessSelection(
  selection: [AssessmentSelection, ...AssessmentSelection[]],
  answers: readonly FollowUpAnswer[] = []
): AssessmentResult {
  const answerById = new Map(
    answers.map((answer) => [answer.questionId, answer])
  );
  const quantities = medicationQuantities(selection);
  // 같은 입력을 요구하는 규칙은 질문 하나로 묶는다(ADR-0008).
  const questions = new Map<string, FollowUpQuestion>();
  const { data } = selection[0];
  const ingredientTotals = totalIngredients(selection);
  const counts = {
    PROHIBITED: 0,
    UNKNOWN: 0,
    APPROVAL_REQUIRED: 0,
    NO_RESTRICTION_FOUND: 0,
  };
  const ingredientDecisions = new Map<string, IngredientDecision>();
  const medications = selection.map(({ input, data }) => {
    const rules = assessMedicationRules(data, ingredientTotals, {
      medicationId: input.medicationId,
      quantity: quantities.get(input.medicationId)!,
      answers: answerById,
    }).map(({ ingredientDecisions: related, question, ...rule }) => {
      for (const entry of related)
        ingredientDecisions.set(
          JSON.stringify([entry.ruleId, entry.whoInn]),
          entry
        );
      if (question) {
        const existing = questions.get(question.questionId);
        if (!existing)
          questions.set(question.questionId, {
            ...question,
            ruleIds: [rule.id],
          });
        // 같은 품목을 여러 줄로 담아도 기준 ID는 한 번만 묶는다.
        else if (!existing.ruleIds.includes(rule.id))
          existing.ruleIds.push(rule.id);
      }
      return rule;
    });
    const status = medicationStatus(data, rules);
    counts[status]++;
    return {
      medicationId: input.medicationId,
      medicationDataVersion: data.medicationDataVersion,
      productName: data.productName,
      imageUrl: data.imageUrl ?? null,
      status,
      displayLabel: decisionLabels[status],
      reason: reasons[status],
      rules,
      nextAction: representativeNextAction(status, rules),
    };
  });
  const referenceSources = new Map(
    medications
      .flatMap(({ rules }) => rules.flatMap(({ evidence }) => evidence))
      .map((source) => [JSON.stringify(source), source])
  );
  return {
    policyVersion: data.policyVersion,
    policyCommitSha: data.policyCommitSha,
    medicationDataVersion: data.medicationDataVersion,
    reviewedOn: data.reviewedOn,
    referenceSources: [...referenceSources.values()],
    medications,
    counts,
    ingredientTotals,
    ingredientDecisions: [...ingredientDecisions.values()],
    questions: [...questions.values()],

    disclaimer: assessmentDisclaimer,
  };
}
