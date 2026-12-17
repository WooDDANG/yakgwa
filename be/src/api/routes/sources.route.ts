import { Router } from "express";
import type { SourcesResponse } from "../../dto/sources.dto.js";
import type { PolicyCatalog } from "../../services/policy-catalog.js";
import { ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { resultSender } from "../result-response.js";

/** 공식 출처 목록 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다. */
export const sourcesFailures = [
  "policy_release_unavailable",
] as const satisfies readonly FailureName[];
const send = resultSender(sourcesFailures);

export function createSourcesRouter(
  catalog: Pick<PolicyCatalog, "listReferenceSources">
) {
  const router = Router();
  router.get("/api/sources", async (_request, response) => {
    const sources = await catalog.listReferenceSources();
    send<SourcesResponse>(
      response,
      sources.ok ? ok({ sources: sources.value }) : sources
    );
  });
  return router;
}
