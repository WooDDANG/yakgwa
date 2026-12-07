import { Router } from "express";
import {
  medicationDetailParams,
  type MedicationDetailResponse,
} from "../../dto/medication-detail.dto.js";
import {
  searchQuery,
  type MedicationSearchResponse,
} from "../../dto/medication-search.dto.js";
import type {
  LoadMedicationDetail,
  SearchMedications,
} from "../../services/policy-release.js";
import { fail, ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { parseOr, resultSender } from "../result-response.js";

/** 의약품 검색 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const medicationSearchFailures = [
  "invalid_search_query",
  "policy_release_unavailable",
] as const satisfies readonly FailureName[];
const sendSearch = resultSender(medicationSearchFailures);

/** 의약품 상세 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const medicationDetailFailures = [
  "invalid_medication_id",
  "medication_not_found",
  "policy_release_unavailable",
] as const satisfies readonly FailureName[];
const sendDetail = resultSender(medicationDetailFailures);

export function createMedicationsRouter(
  searchMedications: SearchMedications,
  loadMedicationDetail: LoadMedicationDetail
) {
  const router = Router();
  router.get("/api/medications", async (request, response) => {
    const query = parseOr(searchQuery, request.query, "invalid_search_query");
    if (!query.ok) {
      sendSearch(response, query);
      return;
    }
    const medications = await searchMedications(query.value.q);
    sendSearch<MedicationSearchResponse>(
      response,
      medications === null
        ? fail("policy_release_unavailable")
        : ok({ medications })
    );
  });
  router.get("/api/medications/:medicationId", async (request, response) => {
    const params = parseOr(
      medicationDetailParams,
      request.params,
      "invalid_medication_id"
    );
    if (!params.ok) {
      sendDetail(response, params);
      return;
    }
    const detail = await loadMedicationDetail(params.value.medicationId);
    if (detail === null) {
      sendDetail(response, fail("policy_release_unavailable"));
      return;
    }
    sendDetail<MedicationDetailResponse>(
      response,
      detail === "medication_not_found" ? fail(detail) : ok(detail)
    );
  });
  return router;
}
