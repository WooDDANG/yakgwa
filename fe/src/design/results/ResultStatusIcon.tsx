import type { DecisionStatus } from "../../features/assessment/types";
import { statusPresentation } from "./statusPresentation";

export default function ResultStatusIcon({
  status,
  className = "",
}: {
  status: DecisionStatus;
  className?: string;
}) {
  const presentation = statusPresentation[status];

  return (
    <span
      aria-hidden="true"
      className={`grid size-14 shrink-0 place-items-center rounded-full ${presentation.badge} ${className}`}
    >
      <img
        src={`/images/design/results/status-${presentation.icon}.svg`}
        alt=""
        className="block size-8"
      />
    </span>
  );
}
