import type { z } from "zod";
import type {
  AssessmentData,
  AssessmentRule,
  FollowUpAnswer,
} from "../entity/assessment.js";
import type { IngredientTotal } from "../entity/assessment-result.js";
import type { IngredientClassification } from "../entity/ingredient-classification.js";
import type { MedicationQuantity } from "./days-supply.js";
import type { InputFieldId } from "./input-registry.js";
import {
  insufficientRuleReason,
  validRuleParameters,
  type RuleDecision,
  type RuleParameterSource,
} from "./rule-decision.js";

/** 규정 적용 대상 유형 */
export type RuleTargetType = AssessmentRule["targetType"];

export const ruleTargetTypes = [
  "ALL",
  "INGREDIENTS",
  "MEDICATION_CLASS",
  "DESTINATION_CLASS",
] as const satisfies readonly RuleTargetType[];

/**
 * 기준을 판정하는 데 필요한 입력 한 가지. **Input Registry**의 필드 ID다.
 * 어디서 얻는지(`USER`·`CATALOG`·`DERIVED`)와 추가 질문으로 묻는지는 레지스트리 필드가 정한다(ADR-0008).
 */
export type RequiredInput = InputFieldId;

/**
 * 판정 요청의 품목 반입 수량과 추가 질문의 답. 의약품 상세처럼 입력이 없으면 생략한다.
 * 답의 질문 ID는 지금의 질문 ID(`<fieldId>:<medicationId>`)로 옮겨 둔다.
 */
export interface RuleInput {
  medicationId: string;
  quantity: MedicationQuantity;
  answers: ReadonlyMap<string, FollowUpAnswer>;
}

/** handler가 기준 하나를 평가할 때 받는 값 */
export interface RuleContext {
  rule: AssessmentRule;
  data: AssessmentData;
  /** 판정 요청의 품목 전체에서 합산한 성분별 함량. 의약품 상세처럼 반입 수량이 없으면 비어 있다. */
  ingredientTotals: readonly IngredientTotal[];
  /** 분류 단계가 정한 품목 성분별 목적지 분류. 목적지의 분류 목록이 없으면 비어 있다. */
  ingredientClassifications: readonly IngredientClassification[];
  /** 판정 요청의 입력. 의약품 상세처럼 요청 없이 기준을 읽을 때는 없다. */
  request?: RuleInput;
}

/**
 * 규칙 유형(`ruleType`) 하나의 handler descriptor.
 * 정책 원본 적재와 판정이 같은 정의를 쓰고, AI가 읽는 capability 목록
 * (`contracts/capabilities/rule-types.json`)도 이 정의로 만든다(#268).
 * 새 규칙 유형은 descriptor 하나와 그 독립 테스트를 더해 지원한다.
 */
export interface RuleHandler<Schema extends z.ZodType = z.ZodType> {
  ruleType: string;
  /** 이 규칙 유형이 무엇을 판정하는지 한두 문장. capability 목록으로 AI 점검기의 분류 프롬프트에 들어간다. */
  description: string;
  /** 파라미터 스키마. 정책 원본 적재 검증과 판정이 같이 쓴다. */
  parameterSchema: Schema;
  /** 이 규칙 유형을 적용할 수 있는 규정 적용 대상 유형 */
  acceptedTargets: readonly RuleTargetType[];
  /** 이 규칙 유형이 요구할 수 있는 입력 전체. capability 목록에 쓴다. */
  possibleInputs: readonly RequiredInput[];
  /**
   * 검증한 파라미터로 보아 이 품목에 기준을 적용할 수 있는지(예: 적용 제형). 없으면 항상 적용한다.
   * false이면 판정 엔진이 그 기준을 품목의 기준 목록에서 뺀다. 파라미터를 읽을 수 없으면 묻지 않는다.
   */
  appliesTo?(params: z.output<Schema>, data: AssessmentData): boolean;
  /**
   * 검증한 파라미터로 기준을 평가한다. 판정 요청 입력이 없어 평가할 수 없으면
   * `undefined`를 돌려주고, 판정 엔진이 기본 판정(판단 보류)을 쓴다.
   */
  evaluate(
    params: z.output<Schema>,
    context: RuleContext
  ): RuleDecision | undefined;
}

/** 규칙 유형별 타입을 지키며 descriptor를 정의한다. */
export function defineRuleHandler<Schema extends z.ZodType>(
  handler: RuleHandler<Schema>
): RuleHandler<Schema> {
  return handler;
}

/**
 * 판정할 수 있는 기준이면 handler 스키마로 검증한 파라미터를, 아니면 null을 돌려준다.
 * 규칙 유형이 다르거나, 받지 않는 적용 대상이거나, 공식 근거가 없거나,
 * 파라미터가 스키마에 맞지 않으면 판정할 수 없다.
 */
export function readHandlerParameters<Schema extends z.ZodType>(
  handler: RuleHandler<Schema>,
  rule: RuleParameterSource
): z.output<Schema> | null {
  if (rule.type !== handler.ruleType) return null;
  if (!handler.acceptedTargets.includes(rule.targetType)) return null;
  return validRuleParameters(rule, handler.parameterSchema);
}

/** handler로 기준을 평가한다. 파라미터를 읽을 수 없으면 근거 부족으로 판단 보류한다. */
export function evaluateWithHandler<Schema extends z.ZodType>(
  handler: RuleHandler<Schema>,
  context: RuleContext
): RuleDecision | undefined {
  const params = readHandlerParameters(handler, context.rule);
  if (params === null) {
    return { status: "UNKNOWN", reason: insufficientRuleReason };
  }
  return handler.evaluate(params, context);
}

/** 품목이 handler의 적용 조건(`appliesTo`)을 넘는지. 파라미터를 읽을 수 없거나 조건이 없으면 true다. */
export function handlerAppliesTo<Schema extends z.ZodType>(
  handler: RuleHandler<Schema>,
  rule: RuleParameterSource,
  data: AssessmentData
): boolean {
  if (!handler.appliesTo) return true;
  const params = readHandlerParameters(handler, rule);
  return params === null || handler.appliesTo(params, data);
}
