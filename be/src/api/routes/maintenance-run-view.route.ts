import { Router } from "express";
import {
  toRunDetailResponse,
  toRunSummaryResponse,
  type MaintenanceRunDetailResponse,
  type MaintenanceRunListResponse,
} from "../../dto/maintenance-run-view.dto.js";
import type { MaintenanceRunViews } from "../../services/maintenance-run-view.js";
import { fail } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { resultSender } from "../result-response.js";

export const maintenanceRunDetailFailures = [
  "maintenance_run_not_found",
] as const satisfies readonly FailureName[];
const send = resultSender(maintenanceRunDetailFailures);

/** 실행 ID가 맞는 형식인지(contracts/maintenance-run.schema.json의 `run_id`와 같다) */
const runIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * 누구나 읽는 유지보수 실행 목록·상세(#400). 관리자 구분과 인증이 없으며 읽기만 한다.
 * 시작·승인·반려는 이 경로에 없고, AI의 알림을 받는 내부 경로(`/internal`)와 섞이지 않는다.
 */
export function createMaintenanceRunViewRouter(views: MaintenanceRunViews) {
  const router = Router();
  router.get("/api/maintenance-runs", async (_request, response) => {
    const runs = await views.list();
    response.json({
      runs: runs.map(toRunSummaryResponse),
    } satisfies MaintenanceRunListResponse);
  });
  router.get("/api/maintenance-runs/:runId", async (request, response) => {
    const { runId } = request.params;
    const found = runIdPattern.test(runId)
      ? await views.get(runId)
      : fail("maintenance_run_not_found");
    send<MaintenanceRunDetailResponse>(
      response,
      found.ok ? { ok: true, value: toRunDetailResponse(found.value) } : found
    );
  });
  return router;
}
