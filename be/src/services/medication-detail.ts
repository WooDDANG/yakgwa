import {
  assessmentDisclaimer,
  type AssessmentData,
} from "../entity/assessment.js";
import { countryName } from "../entity/country.js";
import { decisionLabels } from "../entity/decision-status.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import { destinationClassFor } from "../entity/destination-class.js";
import { isRegulationEffective } from "../entity/regulation.js";
import {
  assessMedicationRules,
  medicationStatus,
  quantityLimit,
} from "../policies/assessment.js";
import { daysSupplyLimit } from "../policies/days-supply.js";

type DetailMedication = MedicationSearchResult &
  Pick<AssessmentData, "medicationClass"> & { approvedDosage: string | null };

type Rule = AssessmentData["rules"][number];

export function describeMedication(
  medication: DetailMedication,
  data: AssessmentData,
  regulations: { countryCode: string; rule: Rule }[]
) {
  const countryRules = new Map<string, Rule[]>();
  for (const { countryCode, rule } of regulations) {
    if (!isRegulationEffective(rule, data.reviewedOn)) continue;
    const rules = countryRules.get(countryCode) ?? [];
    rules.push(rule);
    countryRules.set(countryCode, rules);
  }
  const summaries = [...countryRules]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([countryCode, rules]) => {
      // 상세는 목적지 없이 읽으므로 나라마다 그 나라의 목적지 분류로 기준을 고른다.
      const countryData: AssessmentData = {
        ...data,
        destinationClass: destinationClassFor(
          data.destinationClasses,
          countryCode
        ),
        rules,
      };
      const applicable = assessMedicationRules(countryData, []).map((rule) => {
        // 상세에는 반입 수량이 없으므로 수량 상한처럼 넘을 때의 판정을 조건으로 보여 준다.
        const daysLimit = daysSupplyLimit(rule);
        if (daysLimit) {
          return {
            ...rule,
            status:
              daysLimit.onExceed === "APPROVAL_REQUIRED"
                ? daysLimit.onExceed
                : "UNKNOWN",
            reason: `${daysLimit.maxDays}일분 초과 시 ${decisionLabels[daysLimit.onExceed]}`,
            condition: null,
          } as const;
        }
        const limit = quantityLimit(rule);
        if (!limit) return { ...rule, condition: null };
        const status =
          limit.onExceed === "APPROVAL_REQUIRED" ? limit.onExceed : "UNKNOWN";
        return {
          ...rule,
          status,
          reason: `${limit.maximum} ${limit.unit} 초과 시 ${decisionLabels[limit.onExceed]}`,
          condition: {
            maximum: String(limit.maximum),
            unit: limit.unit,
            onExceed: limit.onExceed,
            ingredients: data.ingredients
              .filter(({ ingredientId }) =>
                rule.targetIngredientIds.includes(ingredientId)
              )
              .map(({ whoInn }) => whoInn),
          },
        } as const;
      });
      const status = medicationStatus(data, applicable);
      const summary =
        applicable.find((rule) => rule.status === status)?.reason ??
        "이 품목에 적용할 수 있는 기준을 확인할 수 없습니다.";

      return {
        details: {
          countryCode,
          countryName: countryName(countryCode),
          status,
          displayLabel: decisionLabels[status],
          summary,
          conditions: applicable.flatMap(({ condition }) =>
            condition ? [condition] : []
          ),
          evidence: applicable.flatMap((rule) => rule.evidence),
        },
        applicable,
      };
    });
  const details = summaries.map((entry) => entry.details);
  const recentUpdates = summaries
    .flatMap(({ details: { countryCode }, applicable }) =>
      applicable.flatMap((rule) =>
        rule.evidence.map((source) => ({
          updatedAt: source.checkedOn ?? data.reviewedOn,
          countryCode,
          summary: rule.reason,
          sourceAuthority: source.authority ?? null,
          sourceUrl: source.url,
        }))
      )
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    ...medication,
    policyVersion: data.policyVersion,
    reviewedOn: data.reviewedOn,
    disclaimer: assessmentDisclaimer,
    countrySummaries: {
      noRestrictionOrConditional: details.filter(
        ({ status }) =>
          status === "NO_RESTRICTION_FOUND" || status === "APPROVAL_REQUIRED"
      ),
      restricted: details
        .filter(({ status }) => status === "PROHIBITED")
        .map(({ summary, ...entry }) => ({ ...entry, reason: summary })),
      undetermined: details.filter(({ status }) => status === "UNKNOWN"),
    },
    recentUpdates,
  };
}

export type LoadMedicationDetail = (
  medicationId: string
) => Promise<
  ReturnType<typeof describeMedication> | "medication_not_found" | null
>;
