// PROTOTYPE: 버리는 코드. #271 결정(Input Registry 추가 질문, 판정 세션 409, coverage)을 가정한 가짜 판정 결과.
// 실제 계약은 #277(Zod 생성)·#280·#283·#285에서 정해지며 이 모양과 다를 수 있다.
import type { DecisionStatus } from "../../../features/assessment/types";

export type QuestionKind = "quantity" | "boolean" | "enum" | "date" | "text";

export type ProtoQuestion = {
  questionId: string;
  fieldId: string;
  /** 품목 질문이면 medicationId, 여행 전체 질문이면 null */
  medicationId: string | null;
  kind: QuestionKind;
  prompt: string;
  ruleIds: string[];
  constraints?: {
    unit?: string;
    exclusiveMinimum?: number;
    options?: { value: string; label: string }[];
    min?: string;
    max?: string;
  };
};

export type ProtoAnswer =
  | { state: "ANSWERED"; value: string | boolean }
  | { state: "DONT_KNOW" };

export type ProtoMedication = {
  medicationId: string;
  productName: string;
  status: DecisionStatus;
  displayLabel: string;
  reason: string;
  nextAction: string;
};

export type Coverage = {
  area: "CUSTOMS" | "PHARMACEUTICAL" | "CONTROLLED_SUBSTANCE";
  areaLabel: string;
  status: "REVIEWED" | "PARTIAL" | "UNSUPPORTED" | "STALE";
  note: string;
};

export type ProtoResult = {
  destinationName: string;
  policyVersion: string;
  reviewedOn: string;
  sessionId: string;
  medications: ProtoMedication[];
  questions: ProtoQuestion[];
  coverage: Coverage[];
  scope: string[];
  unsupportedScope: string[];
  disclaimer: string;
};

const ZOLPIDEM = "00000000-0000-4000-8000-000000000002";
const SYRUP = "00000000-0000-4000-8000-000000000003";

export const coverageLabel: Record<Coverage["status"], string> = {
  REVIEWED: "검토 완료",
  PARTIAL: "일부만 검토",
  UNSUPPORTED: "지원 안 함",
  STALE: "갱신 필요",
};

export function baseResult(version: 1 | 2): ProtoResult {
  const questions: ProtoQuestion[] = [
    {
      questionId: "travel.expectedDate:trip",
      fieldId: "travel.expectedDate",
      medicationId: null,
      kind: "date",
      prompt: "일본 입국 예정일은 언제인가요?",
      ruleIds: ["jp-days-limit"],
      constraints: { min: "2026-12-07", max: "2027-12-31" },
    },
    {
      questionId: `medication.dailyDose:${ZOLPIDEM}`,
      fieldId: "medication.dailyDose",
      medicationId: ZOLPIDEM,
      kind: "quantity",
      prompt: "본인의 하루 복용량은 얼마인가요?",
      ruleIds: ["jp-days-limit", "jp-psychotropic-days"],
      constraints: { unit: "정/일", exclusiveMinimum: 0 },
    },
    {
      questionId: `JP.document.importConfirmation.hasDocument:${ZOLPIDEM}`,
      fieldId: "JP.document.importConfirmation.hasDocument",
      medicationId: ZOLPIDEM,
      kind: "boolean",
      prompt: "일본 수입확인증을 발급받으셨나요?",
      ruleIds: ["jp-import-confirmation"],
    },
    {
      questionId: `medication.carryMethod:${SYRUP}`,
      fieldId: "medication.carryMethod",
      medicationId: SYRUP,
      kind: "enum",
      prompt: "이 약을 어떻게 가져가나요?",
      ruleIds: ["jp-personal-carry"],
      constraints: {
        options: [
          { value: "SELF", label: "본인이 직접 휴대" },
          { value: "COMPANION", label: "동행인이 대신 휴대" },
          { value: "POST", label: "국제우편·택배" },
        ],
      },
    },
    {
      questionId: `medication.prescriberNote:${SYRUP}`,
      fieldId: "medication.prescriberNote",
      medicationId: SYRUP,
      kind: "text",
      prompt: "처방 의사의 소견을 적어 주세요.",
      ruleIds: ["jp-codeine-review"],
    },
  ];
  if (version === 2) {
    questions.push({
      questionId: `medication.supplyStart:${ZOLPIDEM}`,
      fieldId: "medication.supplyStart",
      medicationId: ZOLPIDEM,
      kind: "date",
      prompt: "이 약을 처방받은 날짜는 언제인가요?",
      ruleIds: ["jp-psychotropic-days-v2"],
    });
  }
  return {
    destinationName: "일본",
    policyVersion: version === 1 ? "2026-12-07.1" : "2026-12-09.1",
    reviewedOn: version === 1 ? "2026-12-07" : "2026-12-09",
    sessionId: version === 1 ? "sess-7f3a" : "sess-91c2",
    medications: [
      {
        medicationId: "00000000-0000-4000-8000-000000000001",
        productName: "타이레놀정 500mg",
        status: "NO_RESTRICTION_FOUND",
        displayLabel: "제한 미발견",
        reason: "검토한 일본 일반 의약품 기준에서 제한을 찾지 못했어요.",
        nextAction: "포장 그대로 휴대하세요.",
      },
      {
        medicationId: ZOLPIDEM,
        productName: "스틸녹스정 10mg (졸피뎀)",
        status: "APPROVAL_REQUIRED",
        displayLabel: "사전 승인·서류 필요",
        reason: "향정신약 기준을 넘는지 확인하려면 하루 복용량이 필요해요.",
        nextAction: "수입확인증 신청 여부를 확인하세요.",
      },
      {
        medicationId: SYRUP,
        productName: "코대원포르테시럽",
        status: "UNKNOWN",
        displayLabel: "판단 보류",
        reason: "코데인 함유 시럽의 반입 방식이 확인되지 않았어요.",
        nextAction: "반입 방식을 알려 주시면 다시 판정해요.",
      },
    ],
    questions,
    coverage: [
      {
        area: "CUSTOMS",
        areaLabel: "세관 신고",
        status: "REVIEWED",
        note: "여행자 휴대품 통관 기준을 검토했어요.",
      },
      {
        area: "PHARMACEUTICAL",
        areaLabel: "일반 의약품",
        status: "PARTIAL",
        note: "정제·캡슐만 검토했어요. 시럽·주사제는 검토하지 않았어요.",
      },
      {
        area: "CONTROLLED_SUBSTANCE",
        areaLabel: "마약·향정신약",
        status: "PARTIAL",
        note: "일부 성분만 검토했어요. 정책 담당자 검토 중이에요.",
      },
    ],
    scope: ["본인이 쓸 약", "본인이 직접 휴대", "일본 입국 시점"],
    unsupportedScope: ["국제우편·택배", "다른 사람의 약 대리 운반", "판매·양도"],
    disclaimer:
      "본 결과는 참고용이며 공식 통관 허가를 보장하지 않습니다.",
  };
}

/** 프로토타입 시연용: 답에 따라 판정 문구를 흉내 낸다. 실제 판정 로직이 아니다. */
export function applyAnswers(
  result: ProtoResult,
  answers: Record<string, ProtoAnswer>
): ProtoResult {
  const medications = result.medications.map((medication) => {
    const own = result.questions.filter(
      (q) => q.medicationId === medication.medicationId
    );
    if (own.length === 0) return medication;
    const states = own.map((q) => answers[q.questionId]?.state);
    if (states.some((s) => s === "DONT_KNOW")) {
      return {
        ...medication,
        status: "UNKNOWN" as const,
        displayLabel: "판단 보류",
        reason: "모름으로 답한 항목이 있어 그 기준만 판단을 보류했어요.",
      };
    }
    return medication;
  });
  return { ...result, medications };
}
