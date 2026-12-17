import type { PolicyStatus } from "../../design/admin/adminData";
import { outcomeOf } from "./format";
import type { MaintenanceRunSummary } from "./types";

/**
 * 유지보수 실행을 관리자 목록의 상태로 옮긴다. 진행 중인 실행은 null(목록에 올리지 않는다).
 * BE에 승인·반려 기록이 없어 `approved`·`rejected`·`applied`는 만들지 않는다.
 */
export function policyStatusOf(
  run: MaintenanceRunSummary
): PolicyStatus | null {
  const outcome = outcomeOf(run);
  if (outcome === "QUEUED" || outcome === "RUNNING") return null;
  return outcome === "NO_CHANGE" ? "unchanged" : "review";
}
