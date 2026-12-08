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
export const maintenanceSnapshotFailures = [
  "maintenance_run_not_found",
  "maintenance_snapshot_not_found",
  "maintenance_harness_unavailable",
] as const satisfies readonly FailureName[];
const send = resultSender(maintenanceRunDetailFailures);
const sendSnapshot = resultSender(maintenanceSnapshotFailures);

const sha256Pattern = /^[0-9a-f]{64}$/;
const pdfMagic = Buffer.from("%PDF-");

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
  // 근거 문장에서 원문 스냅샷을 연다. 그 실행의 근거에 있는 해시만 AI에서 읽어 내준다(읽기 전용 중계).
  router.get(
    "/api/maintenance-runs/:runId/snapshots/:sha256",
    async (request, response) => {
      const { runId, sha256 } = request.params;
      const found = !runIdPattern.test(runId)
        ? fail("maintenance_run_not_found")
        : !sha256Pattern.test(sha256)
          ? fail("maintenance_snapshot_not_found")
          : await views.snapshot(runId, sha256);
      if (!found.ok) {
        sendSnapshot(response, found);
        return;
      }
      // 수집한 외부 원문이므로 브라우저가 실행하거나 형식을 추측하지 못하게 한다. PDF가 아니면
      // HTML이어도 글자로만 보여 준다.
      const body = Buffer.from(found.value);
      const isPdf = body.subarray(0, pdfMagic.length).equals(pdfMagic);
      response
        .status(200)
        .set({
          "Content-Type": isPdf
            ? "application/pdf"
            : "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          // PDF는 브라우저 뷰어가 sandbox CSP에서 열리지 않아 글자로 내려 주는 쪽에만 건다
          ...(isPdf ? {} : { "Content-Security-Policy": "sandbox" }),
          "Content-Disposition": `inline; filename="${sha256}.${isPdf ? "pdf" : "txt"}"`,
        })
        .send(body);
    }
  );
  return router;
}
