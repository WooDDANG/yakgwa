import type {
  AssessmentData,
  AssessmentMedication,
  AssessmentPolicy,
  AssessmentSelection,
  FollowUpAnswer,
} from "../../entity/assessment.js";
import {
  externalDosageFormClasses,
  type CatalogItem,
} from "../../entity/catalog.js";
import type { DecisionStatus } from "../../entity/decision-status.js";
import { assessSelection } from "../../policies/assessment.js";
import { isMassUnit } from "../../policies/ingredient-totals.js";

/**
 * 일본 규정 교체 전후 판정 비교(#461). 카탈로그 품목 전체를 같은 입력으로 교체 전·후 정책에 넣어
 * 판정(상태 + 필요 절차)이 어떻게 달라지는지 센다. 판정은 판정 API와 같은 `assessSelection`이라 DB 없이 돈다.
 *
 * 입력은 식약처 카탈로그에서 만든다(`catalogAssessmentData`). 규칙이 읽는 값은 모두 카탈로그 파생값이다.
 * 일본 처방약 범주는 한국 전문의약품이 처방전의약품이라는 간주(D3)를 따른다.
 */

/** 비교할 반입 수량 시나리오. 며칠분은 허가 1일 최대 복용량 기준이고, 외용제는 개수로 센다. */
export interface ComparisonScenario {
  id: string;
  label: string;
  days: number;
  externalCount: number;
}

export const comparisonScenarios: readonly ComparisonScenario[] = [
  { id: "7d", label: "7일분(외용제 10개)", days: 7, externalCount: 10 },
  { id: "45d", label: "45일분(외용제 25개)", days: 45, externalCount: 25 },
  { id: "90d", label: "90일분(외용제 50개)", days: 90, externalCount: 50 },
];

const externalForms = new Set<string>(externalDosageFormClasses);

/** 카탈로그 품목이 쓰는 반입 수량 단위. 식약처 포장 단위(정·캡슐 등)이고 없으면 `단위`다. */
export function itemUnit(item: CatalogItem) {
  return item.mfds?.unitKind || "단위";
}

/** 카탈로그 품목에서 일본 판정 입력을 만든다. 정책 쪽 값(규칙·분류 목록)은 `policy`가 채운다. */
export function catalogAssessmentData(
  item: CatalogItem,
  policy: AssessmentPolicy
): AssessmentData {
  const mfds = item.mfds;
  const unit = itemUnit(item);
  const medicationClass = mfds?.medicationClass ?? "PRESCRIPTION";
  const maxDaily =
    mfds?.maxDailyUnits && Number(mfds.maxDailyUnits) > 0
      ? { quantity: mfds.maxDailyUnits, unit }
      : null;
  const unitTotal =
    mfds?.unitTotalAmount &&
    mfds.unitTotalUnit &&
    isMassUnit(mfds.unitTotalUnit)
      ? { amount: mfds.unitTotalAmount, unit: mfds.unitTotalUnit }
      : null;
  const ingredients = (item.mfdsIngredients ?? []).map((row) => {
    const whoInn = (row.baseNameEn ?? "").trim().toLowerCase();
    return {
      // 영문 기본명을 정하지 못한 성분은 INN이 없어 분류할 수 없다. 원료코드로 구분만 한다.
      ingredientId: whoInn || `unmapped:${row.materialCode}`,
      whoInn,
      amount: row.amountValue,
      amountUnit: row.amountValue ? row.unit : null,
      basisQuantity: "1",
      basisUnit: unit,
      percentage: null,
      saltForm: row.saltSuffixEn?.trim().toLowerCase() || null,
    };
  });
  return {
    ...policy,
    medicationDataVersion: item.itemCode,
    productName: item.productName,
    imageUrl: null,
    medicationClass,
    dosageForm:
      !mfds || mfds.dosageFormClass === "unknown" ? null : mfds.dosageFormClass,
    maxDaily,
    unitTotal,
    destinationClasses: {
      JP:
        medicationClass === "PRESCRIPTION" ? "PRESCRIPTION_CATEGORY" : "OTHER",
    },
    destinationClass:
      medicationClass === "PRESCRIPTION" ? "PRESCRIPTION_CATEGORY" : "OTHER",
    ingredients,
  };
}

/** 시나리오의 반입 수량. 허가 1일 최대 복용량을 모르면 시나리오 일수를 개수로 쓴다. */
export function scenarioInput(
  medicationId: string,
  data: AssessmentData,
  unit: string,
  scenario: ComparisonScenario
): AssessmentMedication {
  const external =
    data.dosageForm !== null &&
    data.dosageForm !== undefined &&
    externalForms.has(data.dosageForm) &&
    data.medicationClass === "OTC";
  if (external) {
    return { medicationId, quantity: scenario.externalCount, unit: "개" };
  }
  const perDay = data.maxDaily ? Number(data.maxDaily.quantity) : 1;
  return {
    medicationId,
    quantity: Math.ceil(perDay * scenario.days * 1000) / 1000,
    unit,
  };
}

/** 비교에 쓰는 판정 요약 */
export interface ComparedOutcome {
  status: DecisionStatus;
  procedures: string[];
  /** 규정 ID → 그 기준의 판정 상태(적용한 규정만) */
  rules: Record<string, DecisionStatus>;
  /** 판단 보류·승인 필요인 기준의 이유 */
  reasons: Record<string, string>;
}

/** 판정 요약의 비교 키. 상태와 필요 절차가 같으면 같은 판정이다. */
export function outcomeKey({ status, procedures }: ComparedOutcome) {
  return procedures.length ? `${status}[${procedures.join("+")}]` : status;
}

/**
 * 한 품목을 판정한다. 교체 전 정책의 본인 1일 복용량 질문(`TRAVELER`)에는 허가 1일 최대 복용량으로
 * 답해, 질문 때문에 판단 보류가 되는 일 없이 같은 입력으로 비교한다.
 */
export function assessForComparison(
  input: AssessmentMedication,
  data: AssessmentData
): ComparedOutcome {
  const selection: [AssessmentSelection] = [{ input, data }];
  let result = assessSelection(selection);
  if (result.questions.length) {
    const answers: FollowUpAnswer[] = result.questions.map((question) => ({
      questionId: question.questionId,
      value: {
        amount: Number(data.maxDaily?.quantity ?? 1),
        unit: question.constraints.unit ?? input.unit,
      },
    }));
    result = assessSelection(selection, answers);
  }
  const [medication] = result.medications;
  const rules = Object.fromEntries(
    medication!.rules.map((rule) => [rule.id, rule.status])
  );
  const reasons = Object.fromEntries(
    medication!.rules
      .filter((rule) => rule.status !== "NO_RESTRICTION_FOUND")
      .map((rule) => [rule.id, rule.reason])
  );
  return {
    status: medication!.status,
    procedures: medication!.requiredProcedures.map(({ type }) => type).sort(),
    rules,
    reasons,
  };
}

/** 한 품목·시나리오의 교체 전후 판정 */
export interface ComparedCase {
  itemCode: string;
  productName: string;
  medicationClass: string;
  permitStatus: string;
  dosageForm: string | null;
  ingredients: string[];
  scenario: string;
  quantity: string;
  before: ComparedOutcome;
  after: ComparedOutcome;
}

export interface TransitionSummary {
  from: string;
  to: string;
  count: number;
  /** 교체 후 판정이 바뀐 이유가 된 규정(교체 후 상태가 교체 전과 다른 규정) → 품목 수 */
  rules: Record<string, number>;
  samples: ComparedCase[];
}

export interface ComparisonSummary {
  scenarioId: string;
  total: number;
  before: Record<string, number>;
  after: Record<string, number>;
  /** 규정 ID → 상태 → 품목 수. 교체 전·후 정책이 각 규정을 어떻게 판정했는지 */
  ruleStatuses: { before: RuleStatusCounts; after: RuleStatusCounts };
  /** 교체 후 규정 ID별 대표 사례(허가 상태가 정상인 품목, 판정이 제한 없음이 아닌 것) */
  ruleSamples: Record<string, ComparedCase[]>;
  transitions: TransitionSummary[];
}

export type RuleStatusCounts = Record<string, Record<string, number>>;

const sampleLimit = 4;
const ruleSampleLimit = 3;

/** 교체 후 판정이 달라지게 한 규정: 교체 후에만 있거나 상태가 바뀐 기준 중 판정이 제한 없음이 아닌 것 */
function changedRules(before: ComparedOutcome, after: ComparedOutcome) {
  return Object.entries(after.rules)
    .filter(
      ([id, status]) =>
        before.rules[id] !== status && status !== "NO_RESTRICTION_FOUND"
    )
    .map(([id]) => id);
}

/** 품목을 하나씩 받아 시나리오별 교체 전후 판정 차이를 센다. */
export class ComparisonAccumulator {
  private readonly byScenario = new Map<
    string,
    {
      total: number;
      before: Map<string, number>;
      after: Map<string, number>;
      ruleStatuses: { before: RuleStatusCounts; after: RuleStatusCounts };
      ruleSamples: Map<string, ComparedCase[]>;
      transitions: Map<string, TransitionSummary>;
    }
  >();

  add(scenarioId: string, comparedCase: ComparedCase) {
    let summary = this.byScenario.get(scenarioId);
    if (!summary) {
      summary = {
        total: 0,
        before: new Map(),
        after: new Map(),
        ruleStatuses: { before: {}, after: {} },
        ruleSamples: new Map(),
        transitions: new Map(),
      };
      this.byScenario.set(scenarioId, summary);
    }
    if (comparedCase.permitStatus === "정상") {
      for (const [id, status] of Object.entries(comparedCase.after.rules)) {
        if (status === "NO_RESTRICTION_FOUND") continue;
        const samples = summary.ruleSamples.get(id) ?? [];
        if (samples.length < ruleSampleLimit) samples.push(comparedCase);
        summary.ruleSamples.set(id, samples);
      }
    }
    const from = outcomeKey(comparedCase.before);
    const to = outcomeKey(comparedCase.after);
    summary.total++;
    for (const side of ["before", "after"] as const) {
      for (const [id, status] of Object.entries(comparedCase[side].rules)) {
        const counts = (summary.ruleStatuses[side][id] ??= {});
        counts[status] = (counts[status] ?? 0) + 1;
      }
    }
    summary.before.set(from, (summary.before.get(from) ?? 0) + 1);
    summary.after.set(to, (summary.after.get(to) ?? 0) + 1);
    if (from === to) return;
    const transitionKey = `${from} -> ${to}`;
    let transition = summary.transitions.get(transitionKey);
    if (!transition) {
      transition = { from, to, count: 0, rules: {}, samples: [] };
      summary.transitions.set(transitionKey, transition);
    }
    transition.count++;
    for (const id of changedRules(comparedCase.before, comparedCase.after)) {
      transition.rules[id] = (transition.rules[id] ?? 0) + 1;
    }
    if (transition.samples.length < sampleLimit) {
      transition.samples.push(comparedCase);
    }
  }

  summaries(): ComparisonSummary[] {
    const counts = (map: Map<string, number>) =>
      Object.fromEntries([...map].sort((a, b) => b[1] - a[1]));
    return [...this.byScenario].map(([scenarioId, summary]) => ({
      scenarioId,
      total: summary.total,
      before: counts(summary.before),
      after: counts(summary.after),
      ruleStatuses: summary.ruleStatuses,
      ruleSamples: Object.fromEntries(summary.ruleSamples),
      transitions: [...summary.transitions.values()].sort(
        (a, b) => b.count - a.count
      ),
    }));
  }
}

/** 카탈로그 품목 전체를 시나리오별로 교체 전후 판정해 센다. */
export function compareCatalog(
  items: Iterable<CatalogItem>,
  policies: { before: AssessmentPolicy; after: AssessmentPolicy },
  scenarios: readonly ComparisonScenario[] = comparisonScenarios,
  filter: (item: CatalogItem) => boolean = () => true
) {
  const accumulator = new ComparisonAccumulator();
  for (const item of items) {
    if (!filter(item)) continue;
    const beforeData = catalogAssessmentData(item, policies.before);
    const afterData = catalogAssessmentData(item, policies.after);
    const unit = itemUnit(item);
    for (const scenario of scenarios) {
      const input = scenarioInput(item.itemCode, afterData, unit, scenario);
      accumulator.add(scenario.id, {
        itemCode: item.itemCode,
        productName: item.productName,
        medicationClass: afterData.medicationClass,
        permitStatus: item.permitStatus ?? "",
        dosageForm: afterData.dosageForm ?? null,
        ingredients: afterData.ingredients.map(
          ({ whoInn, amount, amountUnit }) =>
            `${whoInn || "(INN 없음)"}${amount ? ` ${amount}${amountUnit ?? ""}` : ""}`
        ),
        scenario: scenario.id,
        quantity: `${input.quantity}${input.unit}`,
        before: assessForComparison(input, beforeData),
        after: assessForComparison(input, afterData),
      });
    }
  }
  return accumulator.summaries();
}
