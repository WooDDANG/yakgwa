import { z } from "zod";
import { maintenanceStatuses } from "../entity/maintenance-run.js";

/**
 * AI가 유지보수 실행 상태가 바뀌었다고 알리는 본문. 알림은 "바뀌었다"는 신호일 뿐이라 BE는
 * `status`를 저장하지 않고 `GET /runs/{run_id}`로 다시 읽는다(contracts/README.md).
 */
export const maintenanceNotification = z.object({
  run_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  status: z.enum(maintenanceStatuses).optional(),
});

/** 알림을 처리한 뒤 BE가 저장한 실행 상태 */
export const maintenanceNotificationResult = z.object({
  run_id: z.string(),
  status: z.enum(maintenanceStatuses),
});

export type MaintenanceNotificationResponse = z.infer<
  typeof maintenanceNotificationResult
>;
