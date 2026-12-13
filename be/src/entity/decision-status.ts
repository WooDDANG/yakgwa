/**
 * 판정 상태 표시 문구(#131 사양 표). GLOSSARY 판정 상태 표의 UI 표시에서 이모지를 뺀 문구이고,
 * UNKNOWN만 괄호 보충 "(확인 필요)"도 빼고 "판단 보류"로 쓴다.
 */
export const decisionLabels = {
  PROHIBITED: "반입 금지",
  UNKNOWN: "판단 보류",
  APPROVAL_REQUIRED: "사전 승인·서류 필요",
  NO_RESTRICTION_FOUND: "확인 범위 내 제한 미발견",
} as const;

export type DecisionStatus = keyof typeof decisionLabels;

/** 판정 상태 표시 문구 */
/**
 * 통제 성분 품목이 복용량 같은 답을 기다려 UNKNOWN일 때만 쓰는 표시 문구.
 * 상태(status)는 UNKNOWN 그대로이고 문구만 "문제 없음"으로 읽히지 않게 바꾼다.
 */
export const controlledReviewLabel = "확인 필요(규제 성분)";

/** 통제 성분 품목이 한도 안이라 제한을 못 찾았을 때 쓰는 표시 문구. "완전 안전"으로 읽히지 않게 한다. */
export const controlledClearedLabel = "한도 이내(서류 확인 필요)";

/** 일부 기준이 사전 승인을 확정했지만 다른 기준이 보류라 대표 상태가 UNKNOWN일 때 쓰는 표시 문구. */
export const approvalPendingLabel = "승인 필요 확인됨(일부 판단 보류)";

export type DecisionLabel =
  | (typeof decisionLabels)[DecisionStatus]
  | typeof approvalPendingLabel
  | typeof controlledReviewLabel
  | typeof controlledClearedLabel;

/** 판정 상태 4단계. HTTP 스키마·정책 파일 검증·저장소 검증이 함께 쓴다. */
export const decisionStatuses = [
  "PROHIBITED",
  "UNKNOWN",
  "APPROVAL_REQUIRED",
  "NO_RESTRICTION_FOUND",
] as const satisfies readonly DecisionStatus[];

/** 상한을 넘을 때 규정이 정하는 판정 상태. 수량·며칠분·함유 비율 기준이 함께 쓴다. */
export const exceedStatuses = [
  "PROHIBITED",
  "APPROVAL_REQUIRED",
] as const satisfies readonly DecisionStatus[];

export type ExceedStatus = (typeof exceedStatuses)[number];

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
