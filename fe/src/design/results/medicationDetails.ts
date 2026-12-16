import type { Medication } from "../../features/medication-search/types";

/** 약 상세 API에서 이 화면에 표시하는 필드만 사용한다. */
export type MedicationDetails = Medication & {
  medicationClass?: "OTC" | "PRESCRIPTION";
  approvedDosage?: string | null;
  policyVersion?: string;
  reviewedOn?: string;
  disclaimer?: string;
};
