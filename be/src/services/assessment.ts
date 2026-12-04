import {
  assessMedication,
  type AssessmentData,
  type AssessmentMedication,
} from "../policies/assessment.js";

export type LoadAssessment = (
  medicationId: string
) => Promise<AssessmentData | "unsupported_medication" | null>;

export async function assess(
  load: LoadAssessment,
  medication: AssessmentMedication
) {
  const data = await load(medication.medicationId);
  return data && typeof data !== "string"
    ? assessMedication(medication, data)
    : data;
}
