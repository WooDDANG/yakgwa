import type { AssessmentData } from "./assessment.js";

export interface MedicationSearchResult {
  medicationId: string;
  productName: string;
  manufacturer: string | null;
  dosageForm: string | null;
  category: string | null;
  imageUrl: string | null;
  strengths: {
    whoInn: string;
    amount: string | null;
    amountUnit: string | null;
    basisQuantity: string;
    basisUnit: string;
  }[];
}

export interface MedicationDetailData {
  medication: MedicationSearchResult &
    Pick<AssessmentData, "medicationClass"> & { approvedDosage: string | null };
  data: Omit<AssessmentData, "rules">;
  rules: { countryCode: string; rule: AssessmentData["rules"][number] }[];
}
