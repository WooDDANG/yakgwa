import Icon from "../Icon/Icon";
import type { IconName } from "../Icon/Icon";
import type { DecisionStatus } from "../../features/assessment/types";

// 색상만으로 구분하지 않도록 상태마다 아이콘과 텍스트 라벨을 함께 표시한다(NFR-05).
const statusStyles: Record<
  DecisionStatus,
  { icon: IconName; className: string }
> = {
  NO_RESTRICTION_FOUND: { icon: "statusClear", className: "bg-mint text-teal" },
  APPROVAL_REQUIRED: {
    icon: "statusConditional",
    className: "bg-caution-bg text-caution",
  },
  PROHIBITED: {
    icon: "statusProhibited",
    className: "bg-danger-bg text-danger",
  },
  UNKNOWN: { icon: "statusUnknown", className: "bg-soft text-secondary" },
};

type StatusBadgeProps = {
  status: DecisionStatus;
  /** BE가 내려준 displayLabel. FE가 판정 문구를 만들지 않는다. */
  label: string;
};

function StatusBadge({ status, label }: StatusBadgeProps) {
  const { icon, className } = statusStyles[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs/4 font-semibold whitespace-nowrap ${className}`}
    >
      <Icon name={icon} size={14} />
      {label}
    </span>
  );
}

export default StatusBadge;
