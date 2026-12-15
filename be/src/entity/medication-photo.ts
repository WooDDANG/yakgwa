import type { MedicationSearchResult } from "./medication-search.js";

export const photoMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/** 약 사진. image는 base64(data: 접두사 없음)다. */
export interface MedicationPhoto {
  image: string;
  mime: (typeof photoMimeTypes)[number];
}

/** 사진에서 읽은 내용. 이름·성분은 사진에 보이는 글자만 옮긴 것이다. */
export interface PhotoReading {
  isMedication: boolean;
  productName: string | null;
  ingredients: string[];
  dosageForm: string | null;
  manufacturer: string | null;
  confidence: "high" | "medium" | "low";
}

export interface PhotoSearchResult {
  reading: PhotoReading;
  candidates: { score: number; medication: MedicationSearchResult }[];
}
