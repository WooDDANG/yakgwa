import type { AssessmentRequestItem } from "../features/assessment/types";
import { tylenol } from "./render";

export const ezn6 = {
  ...tylenol,
  medicationId: "00000000-0000-4000-8000-000000000004",
  productName: "이지엔6이브연질캡슐",
  dosageForm: "연질캡슐",
  strengths: [
    {
      whoInn: "ibuprofen",
      amount: "200",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "capsule",
    },
  ],
};

export const tylenolEr = {
  ...tylenol,
  medicationId: "00000000-0000-4000-8000-000000000005",
  productName: "타이레놀8시간이알서방정",
  strengths: [
    {
      whoInn: "paracetamol",
      amount: "650",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
};

/** 조회 기록 목록(`GET /api/assessments/history`)의 기록 카드 예시 */
export function historySummary(
  historyId: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    historyId,
    assessedAt: "2026-12-06T03:00:00.000Z",
    origin: "KR",
    destination: "JP",
    policyVersion: "2026.12.04",
    thumbnailUrl: null,
    medicationCount: 2,
    items: [
      {
        medicationId: tylenol.medicationId,
        productName: tylenol.productName,
        status: "APPROVAL_REQUIRED",
        displayLabel: "사전 승인·서류 필요",
      },
      {
        medicationId: ezn6.medicationId,
        productName: ezn6.productName,
        status: "UNKNOWN",
        displayLabel: "판단 보류",
      },
    ],
    ...overrides,
  };
}

export const mhlwEvidence = {
  url: "https://www.mhlw.go.jp/medicines",
  locator: "2항",
  authority: "MHLW",
  checkedOn: "2026-12-04",
};

/** BE 판정 응답(`POST /api/assessments`)의 예시. 타이레놀은 사전 승인·서류 필요, 이지엔6이브는 판단 보류다. */
export function assessmentResult(overrides: Record<string, unknown> = {}) {
  return {
    historyId: "11111111-1111-4111-8111-111111111111",
    origin: "KR",
    destination: "JP",
    assessedAt: "2026-12-06T03:00:00.000Z",
    policyVersion: "2026.12.04",
    policyCommitSha: "abc1234def",
    medicationDataVersion: "2026.12.04",
    reviewedOn: "2026-12-04",
    referenceSources: [mhlwEvidence],
    medications: [
      {
        medicationId: tylenol.medicationId,
        productName: tylenol.productName,
        medicationDataVersion: "2026.12.04",
        imageUrl: null,
        status: "APPROVAL_REQUIRED",
        displayLabel: "사전 승인·서류 필요",
        reason: "2개월분을 넘으면 사전 확인 서류가 필요합니다.",
        rules: [
          {
            id: "jp-quantity-limit",
            type: "QUANTITY_LIMIT",
            parameters: {},
            targetType: "ALL",
            targetMedicationClass: null,
            targetIngredientIds: [],
            evidence: [mhlwEvidence],
            status: "APPROVAL_REQUIRED",
            displayLabel: "사전 승인·서류 필요",
            reason: "2개월분 초과 시 사전 승인·서류 필요",
          },
        ],
        nextAction: "출국 전에 수량을 확인하세요.",
      },
      {
        medicationId: ezn6.medicationId,
        productName: ezn6.productName,
        medicationDataVersion: "2026.12.04",
        imageUrl: null,
        status: "UNKNOWN",
        displayLabel: "판단 보류",
        reason: "수량을 입력하지 않아 기준을 확정할 수 없습니다.",
        rules: [],
        nextAction: "소지 수량을 입력하고 다시 조회하세요.",
      },
    ],
    counts: {
      PROHIBITED: 0,
      UNKNOWN: 1,
      APPROVAL_REQUIRED: 1,
      NO_RESTRICTION_FOUND: 0,
    },
    ingredientTotals: [],
    ingredientDecisions: [],
    questions: [],
    coverage: {
      complete: false,
      areas: [
        { area: "CUSTOMS", status: "REVIEWED", limitation: null },
        {
          area: "PHARMACEUTICAL",
          status: "PARTIAL",
          limitation:
            "의약품 규정은 일부만 검토했습니다. 이 영역에서 제한을 찾지 못했어도 반입이 허용된다는 뜻은 아닙니다.",
        },
        {
          area: "CONTROLLED_SUBSTANCE",
          status: "UNSUPPORTED",
          limitation:
            "통제 성분 규정은 검토하지 않았습니다. 이 영역의 제한은 판정에 반영되지 않았습니다.",
        },
      ],
    },
    scope: {
      included: ["본인이 쓸 약", "본인이 직접 휴대", "일본 입국 시점"],
      excluded:
        "국제우편 발송, 다른 사람의 약 대리 운반, 판매·양도, 주사제에는 이 판정을 적용할 수 없습니다. 이런 방식이라면 이 결과 대신 일본 당국의 공식 안내를 확인하세요.",
    },
    disclaimer: "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다.",
    ...overrides,
  };
}

/** 조회 기록 상세(`GET /api/assessments/history/{historyId}`): 판정 스냅샷과 당시 요청 입력 */
export function historyDetail(
  historyId: string,
  medications: AssessmentRequestItem[],
  overrides: Record<string, unknown> = {}
) {
  return {
    ...assessmentResult({ historyId, ...overrides }),
    input: { medications },
  };
}
