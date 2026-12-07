import type { IngredientStrength } from "./assessment.js";

export interface MedicationSearchResult {
  medicationId: string;
  productName: string;
  manufacturer: string | null;
  dosageForm: string | null;
  category: string | null;
  imageUrl: string | null;
  strengths: IngredientStrength[];
}
