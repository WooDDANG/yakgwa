import {
  medicationDetailParams,
  type MedicationDetailResponse,
} from "../../dto/medication-detail.dto.js";
import type {
  LoadMedicationDetail,
  SearchMedications,
} from "../../services/policy-release.js";
import { invalidMedicationId, medicationNotFound } from "../errors.js";
import { Router } from "express";
import {
  searchQuery,
  type MedicationSearchResponse,
} from "../../dto/medication-search.dto.js";
import { invalidSearchQuery, policyReleaseUnavailable } from "../errors.js";

export function createMedicationsRouter(
  searchMedications: SearchMedications,
  loadMedicationDetail: LoadMedicationDetail
) {
  const router = Router();
  router.get("/api/medications", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const query = searchQuery.safeParse(request.query);
    if (!query.success) {
      response.status(400).json(invalidSearchQuery);
      return;
    }

    const medications = await searchMedications(query.data.q).catch(
      (error: unknown) => {
        request.log.error({ err: error }, "의약품을 검색하지 못했습니다");
        return null;
      }
    );
    if (medications === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }

    response.json({ medications } satisfies MedicationSearchResponse);
  });
  router.get("/api/medications/:medicationId", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const params = medicationDetailParams.safeParse(request.params);
    if (!params.success) {
      response.status(400).json(invalidMedicationId);
      return;
    }
    const detail = await loadMedicationDetail(params.data.medicationId).catch(
      (error: unknown) => {
        request.log.error({ err: error }, "의약품 상세를 조회하지 못했습니다");
        return null;
      }
    );
    if (detail === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }
    if (detail === "medication_not_found") {
      response.status(404).json(medicationNotFound);
      return;
    }
    response.json(detail satisfies MedicationDetailResponse);
  });
  return router;
}
