import { Router } from "express";
import { country } from "../../entity/country.js";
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
    response.json({ origin: country("KR"), destinations: codes.map(country) });
  });
  return router;
}
