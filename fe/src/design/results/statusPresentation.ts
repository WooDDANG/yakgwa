import type { DecisionStatus } from "../../features/assessment/types";

export type ResultStatus = Exclude<DecisionStatus, "UNKNOWN">;

export const statusOrder: ResultStatus[] = [
  "PROHIBITED",
  "APPROVAL_REQUIRED",
  "NO_RESTRICTION_FOUND",
];

// 시안의 세 가지 표시 그룹만 묶고 원래 판정 코드는 보존한다.
export function resultStatusOf(status: DecisionStatus): ResultStatus {
  return status === "UNKNOWN" ? "APPROVAL_REQUIRED" : status;
}

const reviewPresentation = {
  label: "확인 필요",
  title: "사전 허가 필요 성분 포함 됨",
  badge: "bg-pass-blue text-white",
  border: "border-pass-blue/60",
  text: "text-pass-info",
  tint: "bg-pass-review",
  heading: "bg-pass-blue text-white",
  patternTone: "blue",
  icon: "warning",
} as const;

export const statusPresentation = {
  NO_RESTRICTION_FOUND: {
    label: "반입 가능",
    title: "문제 요소 미발견",
    badge: "bg-pass-slate text-white",
    border: "border-white",
    text: "text-pass-ink",
    tint: "bg-pass-clear",
    heading: "bg-pass-slate text-white",
    patternTone: "slate",
    icon: "check",
  },
  APPROVAL_REQUIRED: reviewPresentation,
  PROHIBITED: {
    label: "반입 금지",
    title: "반입 금지 성분 포함 됨",
    badge: "bg-pass-coral text-white",
    border: "border-pass-coral/70",
    text: "text-pass-deep-coral",
    tint: "bg-pass-prohibited",
    heading: "bg-pass-coral text-white",
    patternTone: "coral",
    icon: "close",
  },
  UNKNOWN: {
    ...reviewPresentation,
    title: "추가 확인이 필요한 약품",
  },
} as const;
