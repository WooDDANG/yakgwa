import type { DecisionStatus } from "../../features/assessment/types";

export const statusOrder: DecisionStatus[] = [
  "NO_RESTRICTION_FOUND",
  "APPROVAL_REQUIRED",
  "PROHIBITED",
  "UNKNOWN",
];

// 색뿐 아니라 아이콘과 판정 라벨로 네 상태를 구분한다.
export const statusPresentation = {
  NO_RESTRICTION_FOUND: {
    badge: "bg-pass-navy text-white",
    border: "border-white",
    text: "text-pass-navy",
    tint: "bg-pass-blue/10",
    icon: "check",
  },
  APPROVAL_REQUIRED: {
    badge: "bg-pass-blue text-white",
    border: "border-pass-blue/60",
    text: "text-pass-blue",
    tint: "bg-pass-blue/10",
    icon: "warning",
  },
  PROHIBITED: {
    badge: "bg-pass-coral text-white",
    border: "border-pass-coral/70",
    text: "text-pass-coral",
    tint: "bg-pass-coral/10",
    icon: "close",
  },
  UNKNOWN: {
    badge: "bg-pass-muted text-white",
    border: "border-pass-muted/45",
    text: "text-pass-muted",
    tint: "bg-pass-muted/10",
    icon: "warning",
  },
} as const;
