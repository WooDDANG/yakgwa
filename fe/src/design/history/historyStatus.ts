import type { DemoMedication } from "../model/types";

export type HistoryStatus = "prohibited" | "caution" | "allowed";

export const historyStatuses = {
  prohibited: {
    label: "반입 불가",
    summary: "bg-pass-history-danger text-pass-deep-coral",
    badge: "bg-pass-coral text-white",
  },
  caution: {
    label: "성분 주의",
    summary: "bg-pass-bg text-pass-link",
    badge: "bg-pass-blue text-white",
  },
  allowed: {
    label: "반입 가능",
    summary: "bg-pass-history-clear text-pass-ink",
    badge: "bg-pass-slate text-white",
  },
} as const;

export function historyStatusOf(medication: DemoMedication): HistoryStatus {
  if (medication.status === "PROHIBITED") return "prohibited";
  return medication.status === "NO_RESTRICTION_FOUND" ? "allowed" : "caution";
}
