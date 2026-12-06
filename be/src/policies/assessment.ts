import { Decimal } from "decimal.js";
import { z } from "zod";
import type {
  AssessmentData,
  AssessmentSelection,
} from "../entity/assessment.js";
import {
  decisionLabels,
  representativeStatus,
  type DecisionStatus,
} from "../entity/decision-status.js";
import {
  convertAmount,
  totalIngredients,
  type IngredientTotal,
} from "./ingredient-totals.js";

type Rule = AssessmentData["rules"][number];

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

function applies(rule: Rule, data: AssessmentData) {
  if (
    (rule.effectiveFrom && rule.effectiveFrom > data.reviewedOn) ||
    (rule.effectiveTo && rule.effectiveTo < data.reviewedOn)
  )
    return false;
  switch (rule.targetType) {
    case "ALL":
      return true;
    case "MEDICATION_CLASS":
      return rule.targetMedicationClass === data.medicationClass;
    case "INGREDIENTS":
      return data.ingredients.some(({ ingredientId }) =>
        rule.targetIngredientIds.includes(ingredientId)
      );
  }
}

function evaluateRule(
  rule: Rule,
  data: AssessmentData,
  totals: IngredientTotal[]
): DecisionStatus {
  if (!rule.evidence.length) return "UNKNOWN";
  if (rule.type === "quantity_limit" && rule.targetType === "INGREDIENTS") {
    const parameters = limitParameters.safeParse(rule.parameters);
    if (!parameters.success) return "UNKNOWN";
    const { maximum, unit, onExceed } = parameters.data;
    const ingredients = new Set(
      data.ingredients
        .filter(({ ingredientId }) =>
          rule.targetIngredientIds.includes(ingredientId)
        )
        .map(({ whoInn }) => whoInn)
    );
    const statuses = totals
      .filter(({ whoInn }) => ingredients.has(whoInn))
      .map((total) => {
        if (total.knownSubtotal === null || total.unit === null)
          return "UNKNOWN";
        const amount = convertAmount(
          new Decimal(total.knownSubtotal),
          total.unit,
          unit
        );
        if (amount === null) return "UNKNOWN";
        if (amount.gt(maximum)) return onExceed;
        return total.amount === null ? "UNKNOWN" : "NO_RESTRICTION_FOUND";
      });
    return representativeStatus(statuses);
  }
  if (!z.strictObject({}).safeParse(rule.parameters).success) return "UNKNOWN";
  return unconditionalStatuses.get(rule.type) ?? "UNKNOWN";
}

export function assessMedicationRules(
  data: AssessmentData,
  totals: IngredientTotal[]
) {
  return data.rules
    .filter((rule) => applies(rule, data))
    .map((rule) => {
      const status = evaluateRule(rule, data, totals);
      return {
        ...rule,
        status,
        displayLabel: decisionLabels[status],
        reason: reasons[status],
      };
    });
}

export function assessSelection(
  selection: [AssessmentSelection, ...AssessmentSelection[]]
) {
  const { data } = selection[0];
  const ingredientTotals = totalIngredients(selection);
  const counts = {
    PROHIBITED: 0,
    UNKNOWN: 0,
    APPROVAL_REQUIRED: 0,
    NO_RESTRICTION_FOUND: 0,
  };
  const medications = selection.map(({ input, data }) => {
    const rules = assessMedicationRules(data, ingredientTotals);
    const status = representativeStatus(rules.map((rule) => rule.status));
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
      nextAction: actions[status],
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
    questions: [],
    disclaimer:
      "이 결과는 여행 준비를 위한 참고 정보이며 공식 반입 허가를 대신하지 않습니다.",
  };
}
