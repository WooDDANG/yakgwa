import { useApiGet } from "../../api/useApiGet";

// BE 지원 국가 응답(`GET /api/countries`)의 국가 형태를 따른다.
export type Country = {
  code: string;
  code3: string;
  name: string;
};

type CountriesResponse = {
  origin: Country;
  destinations: Country[];
};

export type Countries =
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | ({ status: "success" } & CountriesResponse);

export function useCountries(): Countries {
  const state = useApiGet<CountriesResponse>("/countries");
  if (state.status === "success") return { status: "success", ...state.data };
  if (state.status === "error") return { status: "error", retry: state.retry };
  return state;
}

/** 국가 코드에 맞는 국가 이름. 목록에 없으면 코드를 그대로 쓴다. */
export function countryName(countries: Countries, code: string) {
  if (countries.status !== "success") return code;
  return (
    [countries.origin, ...countries.destinations].find(
      (country) => country.code === code
    )?.name ?? code
  );
}
