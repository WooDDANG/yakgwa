import { countries } from "./countries";
import type {
  CountryCode,
  Medication,
  MedicationStrength,
  SearchSnapshot,
} from "./types";

// 서버 조회 기록(#85)으로 옮기기 전까지 쓰는 브라우저 저장 기록이다.
// v1은 예시 의약품 ID만 저장했으므로 v2부터 검색 응답의 품목을 그대로 저장한다.
const STORAGE_KEY = "yakgwa:recent-searches:v2";

type SearchCriteria = Omit<SearchSnapshot, "id">;

function isCountryCode(value: unknown): value is CountryCode {
  return countries.some(({ code }) => code === value);
}

function isStringOrNull(value: unknown): value is string | null {
  return typeof value === "string" || value === null;
}

function isStrength(value: unknown): value is MedicationStrength {
  if (typeof value !== "object" || value === null) return false;
  const strength = value as Partial<Record<keyof MedicationStrength, unknown>>;
  return (
    typeof strength.whoInn === "string" &&
    isStringOrNull(strength.amount) &&
    isStringOrNull(strength.amountUnit) &&
    typeof strength.basisQuantity === "string" &&
    typeof strength.basisUnit === "string"
  );
}

// 저장 기록은 사용자가 바꿀 수 있으므로 화면이 쓰는 필드를 모두 확인한다.
function isMedication(value: unknown): value is Medication {
  if (typeof value !== "object" || value === null) return false;
  const medication = value as Partial<Record<keyof Medication, unknown>>;
  return (
    typeof medication.medicationId === "string" &&
    typeof medication.productName === "string" &&
    isStringOrNull(medication.manufacturer) &&
    isStringOrNull(medication.dosageForm) &&
    (medication.category === undefined ||
      isStringOrNull(medication.category)) &&
    (medication.imageUrl === undefined ||
      isStringOrNull(medication.imageUrl)) &&
    Array.isArray(medication.strengths) &&
    medication.strengths.every(isStrength)
  );
}

function createSnapshot({
  departure,
  destination,
  medications,
}: SearchCriteria): SearchSnapshot {
  const uniqueMedications = medications.filter(
    (medication, index) =>
      medications.findIndex(
        ({ medicationId }) => medicationId === medication.medicationId
      ) === index
  );

  return {
    id: JSON.stringify([
      departure,
      destination,
      uniqueMedications.map(({ medicationId }) => medicationId).sort(),
    ]),
    departure,
    destination,
    medications: uniqueMedications,
  };
}

function parseSnapshot(value: unknown): SearchSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  if (
    !("departure" in value) ||
    !("destination" in value) ||
    !("medications" in value)
  )
    return null;

  const { departure, destination, medications } = value;
  if (
    !isCountryCode(departure) ||
    !isCountryCode(destination) ||
    departure === destination
  )
    return null;
  if (!Array.isArray(medications) || medications.length === 0) return null;
  if (!medications.every(isMedication)) return null;

  return createSnapshot({ departure, destination, medications });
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
