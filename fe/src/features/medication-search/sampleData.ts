import type { Country, Medication } from "./types";

export const countries: Country[] = [
  { code: "KR", name: "대한민국", code3: "KOR" },
  { code: "JP", name: "일본", code3: "JPN" },
  { code: "US", name: "미국", code3: "USA" },
  { code: "SG", name: "싱가포르", code3: "SGP" },
];

// 첨부 시안의 화면 확인용 예시이며 실제 의약품·규정 조회 데이터가 아닙니다.
export const sampleMedications: Medication[] = [
  {
    id: "sample-tylenol",
    name: "타이레놀정 500mg",
    ingredient: "아세트아미노펜",
    category: "해열진통제",
  },
  {
    id: "sample-ezn",
    name: "이지엔6이브 연질캡슐",
    ingredient: "이부프로펜 · 파마브롬",
    category: "",
  },
  {
    id: "sample-zyrtec",
    name: "지르텍정 10mg",
    ingredient: "세티리진염산염",
    category: "항히스타민제",
  },
];

export function getCountry(code: Country["code"]) {
  return countries.find((country) => country.code === code)!;
}
