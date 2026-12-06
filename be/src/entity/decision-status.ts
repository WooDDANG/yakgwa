/** 판정 상태 표시 문구. GLOSSARY 판정 상태 표의 UI 표시(이모지 제외)와 같다. */
export const decisionLabels = {
  PROHIBITED: "반입 금지",
  UNKNOWN: "판단 보류",
  APPROVAL_REQUIRED: "사전 승인·서류 필요",
  NO_RESTRICTION_FOUND: "확인 범위 내 제한 미발견",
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
