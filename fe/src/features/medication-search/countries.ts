import type { Country } from "./types";

// 지원 국가 목록 API(#81) 연결 전까지 사용하는 화면용 국가 목록이다.
export const countries: Country[] = [
  { code: "KR", name: "대한민국", code3: "KOR" },
  { code: "JP", name: "일본", code3: "JPN" },
  { code: "US", name: "미국", code3: "USA" },
  { code: "SG", name: "싱가포르", code3: "SGP" },
];

export function getCountry(code: Country["code"]) {
  return countries.find((country) => country.code === code)!;
}
