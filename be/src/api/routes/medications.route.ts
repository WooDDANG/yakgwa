import express, { Router } from "express";
import { photoSearchRequest } from "../../dto/medication-photo.dto.js";
import type { PhotoSearchResult } from "../../entity/medication-photo.js";
import type { SearchByPhoto } from "../../services/medication-photo.js";
import {
  medicationDetailParams,
  type MedicationDetailResponse,
} from "../../dto/medication-detail.dto.js";
import {
  searchQuery,
  type MedicationSearchResponse,
} from "../../dto/medication-search.dto.js";
import type { PolicyCatalog } from "../../services/policy-catalog.js";
import { ok } from "../../services/result.js";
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

/** 약 사진 검색 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const medicationPhotoFailures = [
  "invalid_photo_request",
  "photo_unreadable",
  "photo_reader_unavailable",
  "policy_release_unavailable",
] as const satisfies readonly FailureName[];
const sendPhoto = resultSender(medicationPhotoFailures);

export function createMedicationsRouter(
  catalog: Pick<PolicyCatalog, "searchMedications" | "loadMedicationDetail">,
  searchByPhoto: SearchByPhoto
) {
  const router = Router();
  // 사진은 base64라 다른 경로보다 본문이 크다. FE가 줄여 보내므로 8 MB면 충분하다.
  router.post(
    "/api/medications/photo-search",
    express.json({ limit: "8mb" }),
    async (request, response) => {
      const body = parseOr(
        photoSearchRequest,
        request.body,
        "invalid_photo_request"
      );
      if (!body.ok) {
        sendPhoto(response, body);
        return;
      }
      sendPhoto<PhotoSearchResult>(response, await searchByPhoto(body.value));
    }
  );
  router.get("/api/medications", async (request, response) => {
    const query = parseOr(searchQuery, request.query, "invalid_search_query");
    if (!query.ok) {
      sendSearch(response, query);
      return;
    }
    const medications = await catalog.searchMedications(query.value.q);
    sendSearch<MedicationSearchResponse>(
      response,
      medications.ok ? ok({ medications: medications.value }) : medications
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
    sendDetail<MedicationDetailResponse>(
      response,
      await catalog.loadMedicationDetail(params.value.medicationId)
    );
  });
  return router;
}
