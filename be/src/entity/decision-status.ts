export const decisionLabels = {
  PROHIBITED: "반입 금지",
  UNKNOWN: "판단 보류",
  APPROVAL_REQUIRED: "조건 확인",
  NO_RESTRICTION_FOUND: "제한 미발견",
} as const;

export type DecisionStatus = keyof typeof decisionLabels;

export function representativeStatus(
  statuses: DecisionStatus[]
): DecisionStatus {
  for (const status of [
    "PROHIBITED",
    "UNKNOWN",
    "APPROVAL_REQUIRED",
    "NO_RESTRICTION_FOUND",
  ] as const) {
    if (statuses.includes(status)) return status;
  }
  return "UNKNOWN";
}
