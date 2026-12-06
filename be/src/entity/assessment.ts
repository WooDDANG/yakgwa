export interface AssessmentMedication {
  medicationId: string;
  quantity?: number;
  unit?: string;
}

export interface AssessmentData {
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  productName: string;
  imageUrl?: string | null;
  medicationClass: "OTC" | "PRESCRIPTION";
  ingredients: {
    ingredientId: string;
    whoInn: string;
    amount: string | null;
    amountUnit: string | null;
    basisQuantity: string;
    basisUnit: string;
  }[];
  rules: {
    id: string;
    type: string;
    parameters: unknown;
    effectiveFrom?: string;
    effectiveTo?: string | null;
    targetType: "ALL" | "INGREDIENTS" | "MEDICATION_CLASS";
    targetMedicationClass: "OTC" | "PRESCRIPTION" | null;
    targetIngredientIds: string[];
    evidence: {
      url: string;
      locator: string;
      authority?: string;
      checkedOn?: string;
    }[];
  }[];
}

export interface AssessmentSelection {
  input: AssessmentMedication;
  data: AssessmentData;
}
