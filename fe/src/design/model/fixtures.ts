import type { DemoCountry, DemoMedication, DemoPass, DemoTrip } from "./types";

// 디자인 확인용 자료이며 실제 의약품 반입 판정과 무관하다.
export const demoCountries: DemoCountry[] = [
  { code: "KR", code3: "KOR", name: "대한민국", city: "서울" },
  { code: "JP", code3: "JPN", name: "일본", city: "도쿄" },
  { code: "US", code3: "USA", name: "미국", city: "로스앤젤레스" },
  { code: "TH", code3: "THA", name: "태국", city: "방콕" },
  { code: "VN", code3: "VNM", name: "베트남", city: "다낭" },
  { code: "GB", code3: "GBR", name: "영국", city: "런던" },
];
export const demoMedications: DemoMedication[] = [
  {
    id: "sample-a",
    name: "예시 의약품 A 500mg",
    ingredient: "예시 성분 A",
    unit: "정",
    status: "NO_RESTRICTION_FOUND",
    displayLabel: "확인 범위 내 제한 미발견",
    reason: "검토한 기준 범위에서 제한이 발견되지 않았습니다.",
    nextAction: "적용 범위와 공식 근거를 확인하세요.",
  },
  {
    id: "sample-b",
    name: "예시 의약품 B 200mg",
    ingredient: "예시 성분 B",
    unit: "정",
    status: "APPROVAL_REQUIRED",
    displayLabel: "사전 승인·서류 필요",
    reason: "반입 전 사전 승인 또는 서류 확인이 필요합니다.",
    nextAction: "필요한 절차와 서류를 확인하세요.",
  },
  {
    id: "sample-c",
    name: "예시 의약품 C 20mg",
    ingredient: "예시 성분 C",
    unit: "정",
    status: "PROHIBITED",
    displayLabel: "반입 금지",
    reason: "반입이 금지된 성분이 포함되어 있습니다.",
    nextAction: "공식 기관의 안내를 확인하세요.",
  },
  {
    id: "sample-d",
    name: "예시 의약품 D 10mg",
    ingredient: "예시 성분 D",
    unit: "캡슐",
    status: "UNKNOWN",
    displayLabel: "판단 보류",
    reason: "근거 또는 입력 정보가 부족해 판단을 보류합니다.",
    nextAction: "확인되지 않은 정보와 공식 근거를 확인하세요.",
  },
];
export function emptyTrip(): DemoTrip {
  return {
    mode: "detailed",
    origin: "",
    destination: "",
    purpose: "",
    stayDays: 0,
    startDate: "2026-12-25",
    items: [],
  };
}
export function countryOf(code: string) {
  return demoCountries.find((country) => country.code === code);
}
export function medicationOf(id: string) {
  return demoMedications.find((medication) => medication.id === id);
}
export function endDateOf(trip: DemoTrip) {
  const start = new Date(trip.startDate + "T00:00:00Z");
  if (Number.isNaN(start.getTime())) return "";
  start.setUTCDate(start.getUTCDate() + Math.max(1, trip.stayDays) - 1);
  return Number.isNaN(start.getTime()) ? "" : start.toISOString().slice(0, 10);
}
export function initialHistories(): DemoPass[] {
  return ["JP", "US", "TH", "JP", "VN", "GB"].map((destination, index) => ({
    id: "demo-history-" + index,
    createdAt: new Date(Date.UTC(2026, 11 - index, 8, 10)).toISOString(),
    trip: {
      mode: index % 2 ? "simple" : "detailed",
      origin: "KR",
      destination,
      purpose: index === 1 ? "출장" : index === 5 ? "유학" : "관광",
      stayDays: index % 2 ? 10 : 5,
      startDate: new Date(Date.UTC(2026, 11 - index, 15))
        .toISOString()
        .slice(0, 10),
      items: demoMedications
        .slice(0, index % 2 ? 2 : 3)
        .map((medication, i) => ({
          medicationId: medication.id,
          quantity: String(i === 1 ? 24 : 10),
        })),
    },
  }));
}
