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

/** 조회 기록에서 불러와 조회 화면에 다시 채우는 목적지와 약 목록 */
export type RestoredSearch = {
  destination: string;
  /** 조회 기록에는 품목 ID만 있어 약 상세 API로 품목 정보를 다시 가져온다. */
  medicationIds: string[];
};
