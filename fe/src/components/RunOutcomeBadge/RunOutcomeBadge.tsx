import { outcomeLabels, outcomeOf } from "../../features/maintenance/format";
import type { Outcome } from "../../features/maintenance/format";
import type { MaintenanceRunSummary } from "../../features/maintenance/types";

// 색상만으로 구분하지 않도록 상태마다 기호와 텍스트 라벨을 함께 보여 준다.
const outcomeStyles: Record<Outcome, { mark: string; className: string }> = {
  QUEUED: { mark: "…", className: "bg-soft text-secondary" },
  RUNNING: { mark: "●", className: "bg-soft text-teal" },
  DONE: { mark: "?", className: "bg-soft text-secondary" },
  NO_CHANGE: { mark: "=", className: "bg-mint text-teal" },
  ESCALATED: { mark: "!", className: "bg-caution-bg text-caution" },
  UNVALIDATED: { mark: "?", className: "bg-caution-bg text-caution" },
  VALIDATED: { mark: "✓", className: "bg-mint text-teal" },
  FAILED: { mark: "✕", className: "bg-danger-bg text-danger" },
  ERROR: { mark: "⚠", className: "bg-danger-bg text-danger" },
};

type RunOutcomeBadgeProps = {
  run: Pick<MaintenanceRunSummary, "status" | "result" | "reviewState">;
};

function RunOutcomeBadge({ run }: RunOutcomeBadgeProps) {
  const outcome = outcomeOf(run);
  const { mark, className } = outcomeStyles[outcome];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs/4 font-semibold whitespace-nowrap ${className}`}
    >
      <span aria-hidden="true">{mark}</span>
      {outcomeLabels[outcome]}
    </span>
  );
}

export default RunOutcomeBadge;
