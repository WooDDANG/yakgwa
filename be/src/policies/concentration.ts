import { Decimal } from "decimal.js";
import { z } from "zod";
import type {
  AssessmentRule,
  AssessmentData,
  MedicationIngredient,
} from "../entity/assessment.js";
import { requiredProcedureTypes } from "../entity/assessment-result.js";
import { exceedStatuses } from "../entity/decision-status.js";
import type { RuleDecision } from "./rule-decision.js";
import { Amount, convertAmount, isMassUnit } from "./ingredient-totals.js";
import { defineRuleHandler, ruleTargetTypes } from "./rule-handler.js";

/**
 * 함유 비율을 품목의 성분 함량과 단위 총중량에서 직접 계산하는 방식(`calculation`). 정책 원본이 기준마다
 * 비율의 분자 기준과 분모 기준, 염 → 유리 염기 환산계수를 선언한다(D1·D2·D17).
 * - `numerator`: `FREE_BASE`는 표시된 염의 함량에 환산계수를 곱한 유리 염기량(각성제 원료 10%·50%),
 *   `LABELED_SALT`는 표시된 염 무게 그대로(코데인 1%)다.
 * - `denominator`: `UNIT_TOTAL_WEIGHT`는 제제 1단위의 총중량이다. 총중량이 없거나 질량 단위가 아니면
 *   (액제의 mL 등) 비율을 계산하지 않고 판단 보류한다.
 * - `freeBaseFactors`: 성분(WHO INN) → 염 형태(`saltForm`) → 환산계수(0 초과 1 이하). 환산계수는 코드에
 *   두지 않고 정책 데이터에서 읽는다. 염 형태가 없는 성분은 유리 염기 표시로 보아 1을 쓴다.
 */
const factors = z.record(
  z.string().min(1),
  z.record(z.string().min(1), z.number().gt(0).max(1))
);

const calculation = z
  .strictObject({
    numerator: z.enum(["FREE_BASE", "LABELED_SALT"]),
    denominator: z.enum(["UNIT_TOTAL_WEIGHT"]),
    freeBaseFactors: factors.optional(),
  })
  .superRefine(({ numerator, freeBaseFactors }, context) => {
    const has = freeBaseFactors !== undefined;
    if (numerator === "FREE_BASE" && !has) {
      context.addIssue({
        code: "custom",
        path: ["freeBaseFactors"],
        message:
          "유리 염기 기준(FREE_BASE)은 환산계수(freeBaseFactors)가 필요하다",
      });
    }
    if (numerator === "LABELED_SALT" && has) {
      context.addIssue({
        code: "custom",
        path: ["freeBaseFactors"],
        message: "표시 염 기준(LABELED_SALT)은 환산계수를 쓰지 않는다",
      });
    }
  });

/**
 * 함유 비율 기준(`concentration_limit`): 대상 성분의 함유 비율(%)이 `maximum`을 넘으면 `onExceed`,
 * 이하면 제한 미발견이다(경계는 포함이라 `maximum`과 같으면 이하다).
 * - `calculation`이 없으면 검토 품목 데이터의 `percentage`를 쓰고, 법령이 한 호에 묶은 성분은
 *   합쳐서 비교한다(#177). 따로 비교할 성분은 규정을 나눈다.
 * - `calculation`이 있으면 성분 함량·염 형태·단위 총중량으로 비율을 계산하고 성분별로 따로 비교한다(D2).
 */
export const concentrationParameters = z.strictObject({
  maximum: z.number().positive().max(100),
  onExceed: z.enum(exceedStatuses),
  /** 기준을 넘어 허가가 필요할 때 받아야 할 절차(ADR-0013). 기준 이하이거나 판단 보류이면 나오지 않는다. */
  requiredProcedure: z.enum(requiredProcedureTypes).optional(),
  calculation: calculation.optional(),
});

type ConcentrationParameters = z.output<typeof concentrationParameters>;
type Calculation = z.output<typeof calculation>;

function evaluatePercentage(
  { maximum, onExceed, requiredProcedure }: ConcentrationParameters,
  rule: AssessmentRule,
  data: AssessmentData
): RuleDecision {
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
      requiredProcedure,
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

type Ratio =
  { ratio: Decimal; whoInn: string } | { unknown: string; whoInn: string };

/** 성분 하나의 함유 비율(%)을 계산한다. 계산할 수 없으면 그 이유를 돌려준다. */
function calculateRatio(
  { numerator, freeBaseFactors }: Calculation,
  ingredient: MedicationIngredient,
  unitTotal: AssessmentData["unitTotal"]
): Ratio {
  const { whoInn, amount, amountUnit, basisQuantity, basisUnit, saltForm } =
    ingredient;
  const unknown = (reason: string): Ratio => ({ unknown: reason, whoInn });
  if (!unitTotal) return unknown("제제 1단위의 총중량을 확인하지 못했습니다");
  if (!isMassUnit(unitTotal.unit)) {
    return unknown(
      `분모가 무게가 아니라(${unitTotal.unit}) 함유 비율(w/w)을 계산할 수 없습니다`
    );
  }
  if (isMassUnit(basisUnit) || volumeUnits.has(basisUnit)) {
    return unknown(
      `함량의 기준 수량 단위(${basisUnit})가 제제 1단위가 아니라 단위 총중량과 맞출 수 없습니다`
    );
  }
  if (amount === null || !amountUnit || !isMassUnit(amountUnit)) {
    return unknown("성분 함량을 확인하지 못했습니다");
  }
  const strength = new Amount(amount);
  const basis = new Amount(basisQuantity);
  const total = new Amount(unitTotal.amount);
  if (
    !strength.isFinite() ||
    strength.isNegative() ||
    !basis.isFinite() ||
    !basis.gt(0) ||
    !total.isFinite() ||
    !total.gt(0)
  ) {
    return unknown("성분 함량이나 단위 총중량의 값이 올바르지 않습니다");
  }
  let factor = new Amount(1);
  const saltKey = saltForm?.trim().toLowerCase();
  if (numerator === "FREE_BASE" && saltKey) {
    const innKey = whoInn.trim().toLowerCase();
    const matches = new Set(
      Object.entries(freeBaseFactors ?? {})
        .filter(([inn]) => inn.trim().toLowerCase() === innKey)
        .flatMap(([, salts]) => Object.entries(salts))
        .filter(([salt]) => salt.trim().toLowerCase() === saltKey)
        .map(([, value]) => value)
    );
    if (matches.size > 1) {
      return unknown(`염 형태 ${saltForm}의 환산계수가 정책에서 서로 다릅니다`);
    }
    const [found] = matches;
    if (found === undefined) {
      return unknown(`염 형태 ${saltForm}의 환산계수가 정책에 없습니다`);
    }
    factor = new Amount(found.toString());
  }
  const base = convertAmount(strength, amountUnit, "mg")!.times(factor);
  const weight = convertAmount(total, unitTotal.unit, "mg")!.times(basis);
  return { ratio: base.div(weight).times(100), whoInn };
}

function evaluateCalculated(
  {
    maximum,
    onExceed,
    requiredProcedure,
    calculation,
  }: ConcentrationParameters,
  rule: AssessmentRule,
  data: AssessmentData
): RuleDecision {
  const targeted = data.ingredients.filter(({ ingredientId }) =>
    rule.targetIngredientIds.includes(ingredientId)
  );
  const results = targeted.map((ingredient) =>
    calculateRatio(calculation!, ingredient, data.unitTotal)
  );
  const shown = (ratio: Decimal) => ratio.toSignificantDigits(4).toString();
  const exceeded = results.flatMap((result) =>
    "ratio" in result && result.ratio.gt(maximum) ? [result] : []
  );
  // 성분별로 따로 비교한다. 하나라도 확인된 비율이 넘으면 나머지를 몰라도 초과다.
  if (exceeded.length) {
    const detail = exceeded
      .map(({ whoInn, ratio }) => `${whoInn} ${shown(ratio)}%`)
      .join(", ");
    return {
      status: onExceed,
      requiredProcedure,
      reason: `${detail}가 기준 ${maximum}%를 넘습니다.`,
    };
  }
  const unknowns = results.flatMap((result) =>
    "unknown" in result ? [`${result.whoInn}: ${result.unknown}`] : []
  );
  if (!results.length || unknowns.length) {
    return {
      status: "UNKNOWN",
      reason: results.length
        ? `함유 비율을 계산하지 못해 기준 ${maximum}%와 비교할 수 없습니다. ${unknowns.join("; ")}.`
        : `대상 성분의 함유 비율을 확인하지 못해 기준 ${maximum}%와 비교할 수 없습니다.`,
    };
  }
  const detail = results
    .map(
      (result) =>
        `${result.whoInn} ${shown((result as { ratio: Decimal }).ratio)}%`
    )
    .join(", ");
  return {
    status: "NO_RESTRICTION_FOUND",
    reason: `${detail}는 기준 ${maximum}% 이하입니다.`,
  };
}

const volumeUnits = new Set(["mL", "ml", "L", "l", "µL", "μL", "uL"]);

function evaluateConcentration(
  params: ConcentrationParameters,
  rule: AssessmentRule,
  data: AssessmentData
): RuleDecision {
  return params.calculation
    ? evaluateCalculated(params, rule, data)
    : evaluatePercentage(params, rule, data);
}

/**
 * 함유 비율 handler. 기존 판정과 같도록 적용 대상은 어느 유형이든 받는다.
 * 필요 입력은 성분별 함유 비율(`percentage`)이거나, `calculation`이 있으면 성분 함량·염 형태·단위 총중량이다.
 */
export const concentrationHandler = defineRuleHandler({
  ruleType: "concentration_limit",
  description:
    "대상 성분의 함유 비율(%)이 상한(maximum)을 넘으면 onExceed(반입 금지나 허가 필요)로 판정한다. 비율은 품목 데이터의 함유 비율 합계를 쓰거나, calculation으로 비율의 분자 기준(유리 염기 환산 또는 표시 염 그대로)과 분모 기준(단위 총중량)을 선언해 성분 함량에서 계산한다. 단위 총중량이 없거나 액제처럼 무게가 아니면 판단 보류다.",
  parameterSchema: concentrationParameters,
  acceptedTargets: ruleTargetTypes,
  possibleInputs: [
    "ingredient.percentage",
    "ingredient.amount",
    "ingredient.saltForm",
    "medication.unitTotal",
  ],
  evaluate: (limit, { rule, data }) => evaluateConcentration(limit, rule, data),
});
