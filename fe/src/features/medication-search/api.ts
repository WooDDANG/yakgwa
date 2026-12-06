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
