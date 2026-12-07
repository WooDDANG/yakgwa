import { z } from "zod";
import {
  followUpQuestionStates,
  travelerDailyDoseKind,
} from "../entity/assessment.js";
import { coverageStatuses, regulatoryAreas } from "../entity/coverage.js";
import { decisionStatuses } from "../entity/decision-status.js";
import { destinationClassTargets } from "../entity/destination-class.js";

const questionId = z.string().min(1).max(128);

/** 추가 질문의 답 하나. 값을 주거나 모름으로 답한다(ADR-0008). */
export const followUpAnswer = z.union([
  z.strictObject({
    questionId,
    value: z.strictObject({
      amount: z.number().positive().meta({
        description:
          "본인 1일 복용량. 반입 수량과 같은 단위이며 소수를 허용합니다.",
      }),
    }),
  }),
  z.strictObject({
    questionId,
    dontKnow: z.literal(true),
  }),
]);

export const assessmentRequest = z.strictObject({
  destination: z.string().regex(/^[A-Z]{2}$/),
  medications: z
    .array(
      z.strictObject({
        medicationId: z.uuid(),
        quantity: z
          .number()
          .int()
          .positive()
          .meta({
            maximum: Number.MAX_SAFE_INTEGER,
          })
          .optional(),
        unit: z
          .string()
          .trim()
          .min(1)
          .max(32)
          .meta({
            type: "string",
            description: "앞뒤 공백을 제거한 뒤 길이가 1~32여야 합니다.",
          })
          .optional(),
      })
    )
    .min(1),
  answers: z.array(followUpAnswer).max(100).optional().meta({
    description: "추가 질문의 답. 지금 필요하지 않은 질문의 답은 무시합니다.",
  }),
});

export const decisionStatus = z.enum(decisionStatuses);
export const evidence = z.object({
  url: z.string(),
  locator: z.string(),
  authority: z.string().optional(),
  checkedOn: z.iso.date().optional(),
});

const contribution = z.object({
  medicationId: z.uuid(),
  amount: z.string().nullable(),
  unit: z.string().nullable(),
});

/** 품목에 적용된 기준 하나의 판정 */
export const assessedRule = z.object({
  id: z.string(),
  type: z.string(),
  parameters: z.unknown().nonoptional(),
  effectiveFrom: z.iso.date().optional(),
  effectiveTo: z.iso.date().nullable().optional(),
  targetType: z.enum([
    "ALL",
    "INGREDIENTS",
    "MEDICATION_CLASS",
    "DESTINATION_CLASS",
  ]),
  targetMedicationClass: z.enum(["OTC", "PRESCRIPTION"]).nullable(),
  targetDestinationClass: z
    .enum(destinationClassTargets)
    .nullable()
    .optional()
    .meta({
      description:
        "대상 유형이 DESTINATION_CLASS일 때 고르는 목적지 분류. 이 필드가 생기기 전에 저장된 조회 기록에는 없습니다.",
    }),
  targetIngredientIds: z.array(z.string()),
  evidence: z.array(evidence),
  status: decisionStatus,
  displayLabel: z.string(),
  reason: z.string(),
  nextAction: z.string().nullable().meta({
    description:
      "이 기준이 판정 상태에 대해 정한 다음 행동. 정하지 않았으면 null입니다.",
  }),
});

/** 품목 하나의 판정 */
export const assessedMedication = z.object({
  medicationId: z.uuid(),
  productName: z.string(),
  medicationDataVersion: z.string(),
  imageUrl: z.string().nullable(),
  status: decisionStatus,
  displayLabel: z.string(),
  reason: z.string(),
  rules: z.array(assessedRule),
  nextAction: z.string().meta({
    description:
      "품목의 대표 다음 행동. 대표 판정을 만든 기준의 다음 행동을 쓰고, 없으면 판정 상태별 기본 문구입니다.",
  }),
});

/** 판정 목적지의 영역별 coverage와 판정 한계 */
export const assessmentCoverage = z
  .object({
    complete: z.boolean().meta({
      description:
        "모든 영역이 REVIEWED일 때만 true입니다. false이면 제한 미발견도 전체 허용을 뜻하지 않습니다.",
    }),
    areas: z.array(
      z.object({
        area: z.enum(regulatoryAreas),
        status: z.enum(coverageStatuses),
        limitation: z.string().nullable().meta({
          description: "판정 한계 문구. REVIEWED이면 null입니다.",
        }),
      })
    ),
  })
  .meta({
    description:
      "정책 버전이 판정 목적지의 규제 영역(세관·의약품·통제 성분)을 어디까지 검토했는지와 판정 한계",
  });

/** 판정이 다루는 반입 방식과 다루지 않는 방식(적용 범위, #256) */
export const assessmentScope = z
  .object({
    included: z.array(z.string()).meta({
      description:
        "판정이 다루는 범위(예: 본인이 쓸 약, 본인이 직접 휴대, 일본 입국 시점). 순서대로 나열합니다.",
    }),
    excluded: z.string().meta({
      description:
        "판정을 적용할 수 없는 반입 방식(국제우편, 대리 운반 등)과 그런 여행자가 할 일",
    }),
  })
  .meta({ description: "판정 목적지의 적용 범위" });

/** 판정 엔진이 적용 기준에서 만든 추가 질문 하나(ADR-0008) */
export const followUpQuestion = z.object({
  questionId: z.string(),
  kind: z.literal(travelerDailyDoseKind),
  medicationId: z.uuid(),
  ruleIds: z.array(z.string()),
  unit: z.string(),
  state: z.enum(followUpQuestionStates),
  prompt: z.string(),
});

export const assessmentResult = z.object({
  policyVersion: z.string(),
  policyCommitSha: z.string(),
  medicationDataVersion: z.string(),
  reviewedOn: z.iso.date(),
  referenceSources: z.array(evidence),
  medications: z.array(assessedMedication),
  counts: z.object({
    PROHIBITED: z.number().int(),
    UNKNOWN: z.number().int(),
    APPROVAL_REQUIRED: z.number().int(),
    NO_RESTRICTION_FOUND: z.number().int(),
  }),
  ingredientTotals: z.array(
    z.object({
      whoInn: z.string(),
      amount: z.string().nullable(),
      unit: z.string().nullable(),
      knownSubtotal: z.string().nullable(),
      contributions: z.array(contribution),
    })
  ),
  ingredientDecisions: z.array(
    z.object({
      ruleId: z.string(),
      whoInn: z.string(),
      status: decisionStatus,
      displayLabel: z.string(),
      maximum: z.string(),
      unit: z.string(),
      knownSubtotal: z.string().nullable(),
      contributions: z.array(contribution),
    })
  ),
  questions: z.array(followUpQuestion),
  coverage: assessmentCoverage,
  scope: assessmentScope,
  disclaimer: z.string(),
});
