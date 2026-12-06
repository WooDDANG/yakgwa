import { countryName } from "../countries/useCountries";
import type { Countries } from "../countries/useCountries";

/** 판정 결과·스냅샷 화면의 제목 */
export function assessmentTitle(countries: Countries, destination: string) {
  return `${countryName(countries, destination)} 입국 판정 결과`;
}
