import type { PolicyRecord, PolicyStatus } from "../../design/admin/adminData";
import { outcomeLabels, outcomeOf } from "./format";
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

const two = (value: number) => String(value).padStart(2, "0");

/** 완료된 유지보수 실행을 관리자 목록의 한 행(`PolicyRecord`)으로 옮긴다. 진행 중이면 null. */
export function policyRecordOf(
  run: MaintenanceRunSummary
): PolicyRecord | null {
  const status = policyStatusOf(run);
  if (!status) return null;
  const at = new Date(run.startedAt);
  return {
    id: run.runId,
    timestamp: `${two(at.getFullYear() % 100)}.${two(at.getMonth() + 1)}.${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`,
    source: "AI 점검",
    medication: "—",
    country: "—",
    change: run.title ?? outcomeLabels[outcomeOf(run)],
    confidence: 0,
    status,
    approvable: false,
    real: true,
  };
}
