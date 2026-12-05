import { countries, sampleMedications } from "./sampleData";
import type { CountryCode, SearchSnapshot } from "./types";

const STORAGE_KEY = "yakgwa:recent-searches:v1";

type SearchCriteria = Omit<SearchSnapshot, "id">;

function isCountryCode(value: unknown): value is CountryCode {
  return countries.some(({ code }) => code === value);
}

function createSnapshot({
  departure,
  destination,
  medicationIds,
}: SearchCriteria): SearchSnapshot {
  const uniqueMedicationIds = [...new Set(medicationIds)];

  return {
    id: JSON.stringify([
      departure,
      destination,
      [...uniqueMedicationIds].sort(),
    ]),
    departure,
    destination,
    medicationIds: uniqueMedicationIds,
  };
}

function parseSnapshot(value: unknown): SearchSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  if (
    !("departure" in value) ||
    !("destination" in value) ||
    !("medicationIds" in value)
  )
    return null;

  const { departure, destination, medicationIds } = value;
  if (
    !isCountryCode(departure) ||
    !isCountryCode(destination) ||
    departure === destination
  )
    return null;
  if (!Array.isArray(medicationIds) || medicationIds.length === 0) return null;
  if (
    !medicationIds.every(
      (id): id is string =>
        typeof id === "string" &&
        sampleMedications.some((medication) => medication.id === id)
    )
  )
    return null;

  return createSnapshot({ departure, destination, medicationIds });
}

export function loadRecentSearches(): SearchSnapshot[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]"
    );
    if (!Array.isArray(stored)) return [];

    const recentSearches: SearchSnapshot[] = [];
    const seenIds = new Set<string>();
    for (const value of stored) {
      const snapshot = parseSnapshot(value);
      if (snapshot && !seenIds.has(snapshot.id)) {
        recentSearches.push(snapshot);
        seenIds.add(snapshot.id);
      }
    }
    return recentSearches;
  } catch {
    // 저장소 접근이 차단되거나 JSON이 손상된 경우 빈 목록으로 시작합니다.
    return [];
  }
}

export function addRecentSearch(
  previous: SearchSnapshot[],
  criteria: SearchCriteria
): SearchSnapshot[] {
  const snapshot = createSnapshot(criteria);
  return [snapshot, ...previous.filter(({ id }) => id !== snapshot.id)];
}

export function saveRecentSearches(recentSearches: SearchSnapshot[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(recentSearches));
  } catch {
    // 저장할 수 없는 환경에서도 현재 화면의 검색 동작은 유지합니다.
  }
}
