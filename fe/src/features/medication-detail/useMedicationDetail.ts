import { useEffect, useState } from "react";
import { classifyApiFailure, getJson } from "../../api/client";
import type { ApiFailure } from "../../api/client";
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

export type MedicationDetailState =
  | { status: "loading" }
  | { status: "error"; failure: ApiFailure }
  | { status: "success"; detail: MedicationDetail };

export function useMedicationDetail(
  medicationId: string
): MedicationDetailState {
  const [settled, setSettled] = useState<{
    medicationId: string;
    state: MedicationDetailState;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getJson<MedicationDetail>(
      `/medications/${encodeURIComponent(medicationId)}`,
      controller.signal
    ).then(
      (detail) =>
        setSettled({ medicationId, state: { status: "success", detail } }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({
          medicationId,
          state: { status: "error", failure: classifyApiFailure(error) },
        });
      }
    );
    return () => controller.abort();
  }, [medicationId]);

  if (settled?.medicationId !== medicationId) return { status: "loading" };
  return settled.state;
}
