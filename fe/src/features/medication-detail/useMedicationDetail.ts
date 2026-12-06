import { useApiGet } from "../../api/useApiGet";
import { medicationPath } from "../medication-search/api";
import type { DecisionStatus, Evidence } from "../assessment/types";
import type { Medication } from "../medication-search/types";

// BE 약 상세 응답(`GET /api/medications/{medicationId}`)의 형태를 따른다.
type CountrySummary = {
  countryCode: string;
  countryName: string;
  status: DecisionStatus;
  displayLabel: string;
  evidence: Evidence[];
};

export type MedicationDetail = Medication & {
  policyVersion: string;
  reviewedOn: string;
  disclaimer: string;
  medicationClass: "OTC" | "PRESCRIPTION";
  approvedDosage: string | null;
  countrySummaries: {
    noRestrictionOrConditional: (CountrySummary & { summary: string })[];
    restricted: (CountrySummary & { reason: string })[];
    undetermined: (CountrySummary & { summary: string })[];
  };
  recentUpdates: {
    updatedAt: string;
    countryCode: string;
    summary: string;
    sourceAuthority: string | null;
    sourceUrl: string;
  }[];
};

export function useMedicationDetail(medicationId: string) {
  return useApiGet<MedicationDetail>(medicationPath(medicationId));
}
