import { assessmentDisclaimer } from "../entity/assessment.js";
import type {
  AssessmentData,
  AssessmentRule,
  AssessmentSelection,
  FollowUpAnswer,
  FollowUpQuestion,
} from "../entity/assessment.js";
import {
  procedureUrgencyRank,
  type AssessedRule,
  type AssessmentResult,
  type IngredientDecision,
  type IngredientTotal,
  type RequiredProcedure,
} from "../entity/assessment-result.js";
import {
  approvalPendingLabel,
  controlledClearedLabel,
  controlledReviewLabel,
  decisionLabels,
  type DecisionLabel,
  representativeStatus,
  type DecisionStatus,
} from "../entity/decision-status.js";
import { totalIngredients } from "./ingredient-totals.js";
import { classifyIngredients, hasUnclassifiable } from "./classify.js";
import { assessCoverage } from "./coverage.js";
import { currentQuestionId } from "./input-registry.js";
import { medicationQuantities } from "./days-supply.js";
import { statusReasons, type RuleDecision } from "./rule-decision.js";
import {
  evaluateWithHandler,
  handlerAppliesTo,
  type RuleInput,
} from "./rule-handler.js";
import { ruleHandlerFor } from "./rule-handlers.js";

const reasons = statusReasons;
const controlledClearedAction =
  "한도 이내라도 통제 성분입니다. 처방전과 영문 진단서(약 이름·용량 포함)를 지참하고 출국 전에 공식 안내를 확인하세요.";
const actions: Record<DecisionStatus, string> = {
  PROHIBITED: "해당 의약품의 반입을 피하고 공식 안내를 확인하세요.",
  UNKNOWN: "출국 전에 관할 기관의 공식 안내를 확인하세요.",
  APPROVAL_REQUIRED: "출국 전에 필요한 서류와 신청 절차를 확인하세요.",
  NO_RESTRICTION_FOUND: "출국 전에 최신 공식 안내를 확인하세요.",
};

function applies(rule: AssessmentRule, data: AssessmentData) {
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

/** 기준 판정과 함께, 판정 엔진이 질문·성분 판정으로 묶을 중간 결과 */
export interface RuleEvaluation extends AssessedRule {
  ingredientDecisions: IngredientDecision[];
  question?: RuleDecision["question"];
  requiredProcedure?: RequiredProcedure["type"];
}

/**
 * 반입 수량을 받지 못해 상한 기준(수량·함량·일수·개수)을 평가하지 못했으면 기준을 넘는 것으로 보고 `onExceed`(승인 필요)로 안내한다.
 * 사용자의 보수적 안내 결정이다. 본인 1일 복용량을 답해야 하는 질문이 걸린 판정은 답을 받아 판정하므로 건드리지 않는다.
 */
function conservativeApproval(
  rule: Pick<AssessmentRule, "parameters">,
  decision: RuleDecision
): Pick<RuleDecision, "status" | "reason" | "requiredProcedure"> | undefined {
  const { onExceed, requiredProcedure } = rule.parameters as {
    onExceed?: unknown;
    requiredProcedure?: RequiredProcedure["type"];
  };
  if (
    decision.status !== "UNKNOWN" ||
    decision.question ||
    onExceed !== "APPROVAL_REQUIRED"
  )
    return undefined;
  return {
    status: "APPROVAL_REQUIRED",
    reason: `${decision.reason} 확인하지 못한 부분은 기준을 넘는 것으로 보고 승인이 필요한 것으로 안내합니다.`,
    requiredProcedure,
  };
}

export function assessMedicationRules(
  data: AssessmentData,
  totals: IngredientTotal[],
  input?: RuleInput
): RuleEvaluation[] {
  // classify → verdict: 판정 규칙이 읽을 성분 분류는 규칙마다 따로 확인하지 않고 품목마다 한 번 정해 맥락으로 넘긴다.
  const ingredientClassifications = classifyIngredients(data);
  return data.rules
    .filter((rule) => applies(rule, data))
    .filter((rule) => {
      const handler = ruleHandlerFor(rule.type);
      return !handler || handlerAppliesTo(handler, rule, data);
    })
    .map(({ nextActions, ...rule }) => {
      const handler = ruleHandlerFor(rule.type);
      // 지원하지 않는 규칙 유형이거나 handler가 평가하지 못하면 판단 보류한다.
      const decision: RuleDecision = (handler &&
        evaluateWithHandler(handler, {
          rule,
          data,
          ingredientTotals: totals,
          ingredientClassifications,
          request: input,
        })) ?? { status: "UNKNOWN", reason: reasons.UNKNOWN };
      const conservative =
        input?.quantity.status === "MISSING_QUANTITY" &&
        conservativeApproval(rule, decision);
      if (conservative) Object.assign(decision, conservative);
      const { status } = decision;
      return {
        ...rule,
        ingredientDecisions: decision.ingredientDecisions ?? [],
        status,
        displayLabel: decisionLabels[status],
        reason: decision.reason,
        nextAction: nextActions?.[status] ?? null,
        question: decision.question,
        requiredProcedure: decision.requiredProcedure,
      };
    });
}

/**
 * 대표 판정을 만든 기준의 다음 행동. 같은 상태의 기준이 여럿이면 필요 절차가 가장 긴급한
 * 기준을 먼저 쓰고(긴급도가 같으면 앞선 기준), 그런 기준이 없으면 상태별 고정 문구다.
 */
export function representativeNextAction(
  status: DecisionStatus,
  rules: {
    status: DecisionStatus;
    nextAction: string | null;
    requiredProcedure?: RequiredProcedure["type"];
  }[]
) {
  let best: (typeof rules)[number] | undefined;
  for (const rule of rules) {
    if (rule.status !== status || !rule.nextAction) continue;
    if (
      !best ||
      procedureUrgencyRank(rule.requiredProcedure) <
        procedureUrgencyRank(best.requiredProcedure)
    )
      best = rule;
  }
  return best?.nextAction ?? actions[status];
}

export function medicationStatus(
  data: AssessmentData,
  rules: (Pick<AssessmentRule, "targetType" | "targetIngredientIds"> & {
    status: DecisionStatus;
  })[]
) {
  // 분류할 수 없는 성분이 있으면 그 품목은 판단 보류다(금지 판정은 그대로 이긴다).
  const unclassifiable = hasUnclassifiable(classifyIngredients(data));
  const status = representativeStatus([
    ...rules.map((rule) => rule.status),
    ...(unclassifiable ? (["UNKNOWN"] as const) : []),
  ]);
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
): Omit<AssessmentResult, "scope"> {
  // 적용 범위는 판정 목적지로 정하므로 목적지를 아는 판정 서비스가 더한다.
  // 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)의 답도 받는다. 같은 질문에 지금의 ID와
  // 예전 ID로 모두 답했으면 지금의 ID로 준 답을 쓴다.
  const answerById = new Map<string, FollowUpAnswer>();
  for (const answer of answers) {
    const questionId = currentQuestionId(answer.questionId);
    if (questionId !== answer.questionId && answerById.has(questionId))
      continue;
    answerById.set(questionId, answer);
  }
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
    const procedures = new Map<RequiredProcedure["type"], RequiredProcedure>();
    const urgencies: Partial<Record<string, RequiredProcedure["type"]>> = {};
    let awaitingAnswer = false;
    const rules = assessMedicationRules(data, ingredientTotals, {
      medicationId: input.medicationId,
      quantity: quantities.get(input.medicationId)!,
      answers: answerById,
    }).map(
      ({
        ingredientDecisions: related,
        question,
        requiredProcedure,
        ...rule
      }) => {
        if (requiredProcedure && rule.status === "APPROVAL_REQUIRED") {
          urgencies[rule.id] = requiredProcedure;
          const basis = { ruleId: rule.id, evidence: rule.evidence };
          const existing = procedures.get(requiredProcedure);
          if (existing) existing.basis.push(basis);
          else
            procedures.set(requiredProcedure, {
              type: requiredProcedure,
              guidance: rule.nextAction ?? actions.APPROVAL_REQUIRED,
              basis: [basis],
            });
        }
        for (const entry of related)
          ingredientDecisions.set(
            JSON.stringify([entry.ruleId, entry.whoInn]),
            entry
          );
        if (question) {
          if (question.state === "AWAITING_ANSWER") awaitingAnswer = true;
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
      }
    );
    const status = medicationStatus(data, rules);
    counts[status]++;
    const classifications = classifyIngredients(data);
    // 규제 목록에 있는 성분은 "문제 없음"으로 읽히지 않게 문구만 바꾼다(상태는 그대로).
    const controlled = classifications.some(
      ({ code }) =>
        code !== "NOT_IN_LIST" &&
        code !== "NOT_LISTED" &&
        code !== "UNCLASSIFIABLE"
    );
    const cleared = controlled && status === "NO_RESTRICTION_FOUND";
    const approvalFound =
      status === "UNKNOWN" &&
      rules.some((rule) => rule.status === "APPROVAL_REQUIRED");
    const displayLabel: DecisionLabel = approvalFound
      ? approvalPendingLabel
      : controlled && status === "UNKNOWN" && awaitingAnswer
        ? controlledReviewLabel
        : cleared
          ? controlledClearedLabel
          : decisionLabels[status];
    const unclassified = classifications
      .filter(({ code }) => code === "UNCLASSIFIABLE")
      .map(({ whoInn, ingredientId }) => whoInn || ingredientId);
    return {
      medicationId: input.medicationId,
      medicationDataVersion: data.medicationDataVersion,
      productName: data.productName,
      imageUrl: data.imageUrl ?? null,
      status,
      displayLabel,
      reason:
        // 분류 때문에 보류된 경우에만 이유에 적는다(기준이 이미 UNKNOWN이면 그쪽이 원인이다).
        status === "UNKNOWN" &&
        unclassified.length &&
        !rules.some((rule) => rule.status === "UNKNOWN")
          ? `${reasons[status]} 분류할 수 없는 성분: ${unclassified.join(", ")}`
          : reasons[status],
      rules,
      nextAction: [
        representativeNextAction(
          status,
          rules.map((rule) => ({
            ...rule,
            requiredProcedure: urgencies[rule.id],
          }))
        ),
        ...(cleared ? [controlledClearedAction] : []),
      ].join(" "),
      requiredProcedures:
        status === "PROHIBITED" ? [] : [...procedures.values()],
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
    coverage: assessCoverage(data.coverage),
    disclaimer: assessmentDisclaimer,
  };
}
