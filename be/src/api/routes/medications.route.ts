import { Router } from "express";
import {
  searchQuery,
  type MedicationSearchResponse,
} from "../../dto/medication-search.dto.js";
import { invalidSearchQuery, policyReleaseUnavailable } from "../errors.js";
import type { SearchMedications } from "../../services/medication-search.js";

export function createMedicationsRouter(searchMedications: SearchMedications) {
  const router = Router();
  router.get("/api/medications", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const query = searchQuery.safeParse(request.query);
    if (!query.success) {
      response.status(400).json(invalidSearchQuery);
      return;
    }

    const medications = await searchMedications(query.data.q).catch(() => null);
    if (medications === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }

    response.json({ medications } satisfies MedicationSearchResponse);
  });
  return router;
}
