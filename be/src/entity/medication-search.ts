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
