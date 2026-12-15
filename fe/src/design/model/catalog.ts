import type { Country } from "../../features/countries/useCountries";
import {
  formatStrengths,
  medicationUnits,
} from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";
import type { DemoMedication, DemoTrip } from "./types";

// API가 돌려준 국가·약 정보를 화면 어디서나 코드·ID로 찾도록 보관한다.
// 국가는 DemoProvider가 불러올 때, 약은 검색·판정·기록 복원에서 담는다.
const countries = new Map<string, Country>();
const medications = new Map<string, Medication>();

export function rememberCountries(list: Country[]) {
  for (const country of list) countries.set(country.code, country);
}
export function countryOf(code: string) {
  return countries.get(code);
}
export function rememberMedication(medication: Medication) {
  medications.set(medication.medicationId, medication);
}
export function medicationOf(id: string) {
  return medications.get(id);
}
/** 보관한 약 정보로 만든 화면용 이름·성분·단위. 모르면 undefined. */
export function medicationLabelOf(id: string) {
  const medication = medications.get(id);
  if (!medication) return undefined;
  return {
    name: medication.productName,
    ingredient: formatStrengths(medication),
    unit: medicationUnits(medication)[0] ?? "",
  };
}

export function emptyTrip(origin = ""): DemoTrip {
  return {
    mode: "detailed",
    origin,
    destination: "",
    purpose: "",
    stayDays: 0,
    startDate: "2026-12-25",
    items: [],
  };
}
export function endDateOf(trip: DemoTrip) {
  const start = new Date(trip.startDate + "T00:00:00Z");
  if (Number.isNaN(start.getTime())) return "";
  start.setUTCDate(start.getUTCDate() + Math.max(1, trip.stayDays) - 1);
  return Number.isNaN(start.getTime()) ? "" : start.toISOString().slice(0, 10);
}

export type { DemoMedication };
