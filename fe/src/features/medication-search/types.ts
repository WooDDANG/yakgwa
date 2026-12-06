// BE 의약품 검색 응답(`GET /api/medications`)의 품목 형태를 따른다.
export type MedicationStrength = {
  whoInn: string;
  amount: string | null;
  amountUnit: string | null;
  basisQuantity: string;
  basisUnit: string;
};

export type Medication = {
  medicationId: string;
  productName: string;
  manufacturer: string | null;
  dosageForm: string | null;
  category?: string | null;
  imageUrl?: string | null;
  strengths: MedicationStrength[];
};
