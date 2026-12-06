import { getJson } from "../../api/client";
import type { Medication } from "./types";

export async function searchMedications(query: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ q: query });
  const { medications } = await getJson<{ medications: Medication[] }>(
    `/medications?${params}`,
    signal
  );
  return medications;
}

/** 조회 기록을 다시 채울 때 품목 정보를 약 상세 API로 가져온다. */
export function fetchMedication(medicationId: string) {
  return getJson<Medication>(medicationPath(medicationId));
}

/** 약 상세(`GET /api/medications/{medicationId}`) 경로 */
export function medicationPath(medicationId: string) {
  return `/medications/${encodeURIComponent(medicationId)}`;
}
