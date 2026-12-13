import { classifyApiFailure, postJson } from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import type { Medication } from "../../features/medication-search/types";

const MAX_SIDE = 1024;

export type PhotoSearchResult = {
  reading: { isMedication: boolean; productName: string | null };
  candidates: { score: number; medication: Medication }[];
};

/** 사진을 긴 변 1024px의 JPEG base64로 줄인다. 휴대폰 사진(수 MB)을 그대로 보내지 않으려는 것이다. */
export async function shrinkPhoto(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return url.slice(url.indexOf(",") + 1);
}

export async function searchByPhoto(file: File) {
  return postJson<PhotoSearchResult>("/medications/photo-search", {
    image: await shrinkPhoto(file),
    mime: "image/jpeg",
  });
}

export function photoSearchErrorMessage(error: unknown) {
  return apiFailureMessage(classifyApiFailure(error), {
    "invalid-request":
      "사진을 읽을 수 없는 형식이에요. 다른 사진으로 시도해 주세요.",
    unexpected: "사진을 읽지 못했어요. 더 선명한 사진으로 다시 시도해 주세요.",
    unavailable: "지금은 사진으로 검색할 수 없어요. 이름으로 검색해 주세요.",
  });
}
