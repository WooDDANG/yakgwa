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

export type SearchSnapshot = {
  id: string;
  // 출발 국가는 한국으로 고정이므로 목적지 국가 코드(ISO 3166-1 alpha-2)만 저장한다.
  destination: string;
  medications: Medication[];
};
