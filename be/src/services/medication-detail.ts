import type { AssessmentData } from "../entity/assessment.js";
import { countryName } from "../entity/country.js";
import {
  decisionLabels,
  representativeStatus,
} from "../entity/decision-status.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import { assessMedicationRules } from "../policies/assessment.js";

type DetailMedication = MedicationSearchResult &
  Pick<AssessmentData, "medicationClass"> & { approvedDosage: string | null };

export function describeMedication(
  medication: DetailMedication,
  data: AssessmentData,
  countryRules: Map<string, AssessmentData["rules"]>
) {
  const summaries = [...countryRules].map(([countryCode, rules]) => {
    const applicable = assessMedicationRules({ ...data, rules }, []);
    const status = representativeStatus(applicable.map((rule) => rule.status));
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
      },
      applicable,
    };
  });
  const details = summaries.map((entry) => entry.details);
  const recentUpdates = summaries
    .flatMap(({ details: { countryCode }, applicable }) =>
      applicable.flatMap((rule) =>
        rule.evidence.map((source) => ({
          updatedAt: rule.effectiveFrom ?? data.reviewedOn,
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
    countrySummaries: {
      noRestrictionOrConditional: details.filter(
        ({ status }) =>
          status === "NO_RESTRICTION_FOUND" || status === "APPROVAL_REQUIRED"
      ),
      restricted: details
        .filter(({ status }) => status === "PROHIBITED")
        .map(({ summary, ...entry }) => ({
          ...entry,
          reason: summary,
        })),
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
