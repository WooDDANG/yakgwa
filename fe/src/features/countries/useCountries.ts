import { useEffect, useState } from "react";
import { getJson } from "../../api/client";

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
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{
    attempt: number;
    result: CountriesResponse | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getJson<CountriesResponse>("/countries", controller.signal).then(
      (result) => setSettled({ attempt, result }),
      () => {
        if (!controller.signal.aborted) setSettled({ attempt, result: null });
      }
    );
    return () => controller.abort();
  }, [attempt]);

  if (settled?.attempt !== attempt) return { status: "loading" };
  if (settled.result === null) {
    return { status: "error", retry: () => setAttempt((value) => value + 1) };
  }
  return { status: "success", ...settled.result };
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
