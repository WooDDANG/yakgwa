import express, { Router } from "express";
import {
  maintenanceNotification,
  type MaintenanceNotificationResponse,
} from "../../dto/maintenance-notification.dto.js";
import { requireInternalToken } from "../../middlewares/internal-token.js";
import type { MaintenanceRuns } from "../../services/maintenance-run.js";
import { ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { parseOr, resultSender } from "../result-response.js";

export const maintenanceNotificationFailures = [
  "invalid_maintenance_notification",
  "maintenance_run_not_found",
  "maintenance_harness_unavailable",
] as const satisfies readonly FailureName[];
const send = resultSender(maintenanceNotificationFailures);

/** AI가 보내는 유지보수 실행 상태 알림을 받는 내부 경로(#387) */
export function createMaintenanceNotificationRouter(
  internalToken: string,
  runs: Pick<MaintenanceRuns, "sync">
) {
  const router = Router();
  router.post(
    "/internal/maintenance-runs/notifications",
    requireInternalToken(internalToken),
    express.json({ limit: "4kb" }),
    async (request, response) => {
      const parsed = parseOr(
        maintenanceNotification,
        request.body,
        "invalid_maintenance_notification"
      );
      if (!parsed.ok) {
        send(response, parsed);
        return;
      }
      const synced = await runs.sync(parsed.value.run_id);
      send<MaintenanceNotificationResponse>(
        response,
        synced.ok
          ? ok({ run_id: synced.value.id, status: synced.value.status })
          : synced
      );
    }
  );
  return router;
}
