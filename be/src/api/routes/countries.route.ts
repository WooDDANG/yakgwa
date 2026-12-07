import { Router } from "express";
import type { CountriesResponse } from "../../dto/countries.dto.js";
import { country, originCountry } from "../../entity/country.js";
import { fail, ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { resultSender } from "../result-response.js";

export type ListDestinations = () => Promise<string[] | null>;

/** 목적지 국가 목록 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const countriesFailures = [
  "policy_release_unavailable",
] as const satisfies readonly FailureName[];
const send = resultSender(countriesFailures);

export function createCountriesRouter(listDestinations: ListDestinations) {
  const router = Router();
  router.get("/api/countries", async (_request, response) => {
    const codes = await listDestinations();
    send<CountriesResponse>(
      response,
      codes === null
        ? fail("policy_release_unavailable")
        : ok({
            origin: originCountry,
            destinations: codes
              .map(country)
              .filter((destination) => destination !== null),
          })
    );
  });
  return router;
}
