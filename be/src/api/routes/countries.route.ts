import { Router } from "express";
import type { CountriesResponse } from "../../dto/countries.dto.js";
import { country, originCountry } from "../../entity/country.js";
import { policyReleaseUnavailable } from "../errors.js";

export type ListDestinations = () => Promise<string[] | null>;

export function createCountriesRouter(listDestinations: ListDestinations) {
  const router = Router();
  router.get("/api/countries", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    const codes = await listDestinations().catch(() => null);
    if (codes === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }
    response.json({
      origin: originCountry,
      destinations: codes
        .map(country)
        .filter((destination) => destination !== null),
    } satisfies CountriesResponse);
  });
  return router;
}
