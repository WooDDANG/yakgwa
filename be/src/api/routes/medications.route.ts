import { Router } from "express";
import { z } from "zod";
import type { SearchMedications } from "../../services/medication-search.js";

const searchQuery = z.object({ q: z.string().trim().min(1).max(100) });

export function createMedicationsRouter(searchMedications: SearchMedications) {
  const router = Router();
  router.get("/api/medications", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const query = searchQuery.safeParse(request.query);
    if (!query.success) {
      response.status(400).json({ code: "INVALID_SEARCH_QUERY" });
      return;
    }

    const medications = await searchMedications(query.data.q).catch(() => null);
    if (medications === null) {
      response.status(503).json({ code: "POLICY_RELEASE_UNAVAILABLE" });
      return;
    }

    response.json({ medications });
  });
  return router;
}
