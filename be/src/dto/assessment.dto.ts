import { z } from "zod";
import { requiredProcedureTypes } from "../entity/assessment-result.js";
import {
  followUpQuestionStates,
  inputFieldKinds,
  travelerDailyDoseKind,
} from "../entity/assessment.js";
import { coverageStatuses, regulatoryAreas } from "../entity/coverage.js";
import { decisionStatuses } from "../entity/decision-status.js";
import { destinationClassTargets } from "../entity/destination-class.js";
import { evidenceGrades } from "../entity/evidence-grade.js";

const questionId = z.string().min(1).max(128).meta({
  description:
    "답하는 추가 질문의 ID(품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`). 예전 조회 기록을 재조회할 수 있도록 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)도 받습니다.",
});

/**
 * 추가 질문의 답 값. 모양은 질문의 kind를 따른다. kind와 제약(enum 값 목록, 하한 등)에 맞는지는
 * 판정 요청을 받을 때 Input Registry로 검사한다(#282).
 */
const followUpAnswerValue = z.union([
  z
    .strictObject({
      amount: z.number().positive().meta({
        description:
          "quantity 질문의 값(예: 본인 1일 복용량). 질문의 constraints.unit 단위이며 소수를 허용합니다.",
      }),
      unit: z.string().min(1).max(32).optional().meta({
        description:
          "값의 단위. 생략하면 질문의 constraints.unit으로 봅니다. 다르면 환산하지 않고 그 기준만 판단 보류합니다.",
      }),
    })
    .meta({ description: "quantity 질문의 답" }),
  z.boolean().meta({ description: "boolean 질문의 답(예·아니요)" }),
  z.string().min(1).max(128).meta({
    description:
      "enum 질문의 답(constraints.values 중 하나) 또는 date 질문의 답(YYYY-MM-DD)",
  }),
]);

/** 추가 질문의 답 하나. 값을 주거나 모름으로 답한다(ADR-0008). */
export const followUpAnswer = z.union([
  z.strictObject({
    questionId,
    value: followUpAnswerValue,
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
    description:
      "추가 질문의 답. 지금 필요하지 않은 질문의 답은 무시합니다. sessionId를 주면 그 판정 세션이 발급한 질문의 답만 씁니다.",
  }),
  sessionId: z.uuid().optional().meta({
    description:
      "이어 갈 판정 세션의 ID(앞선 판정 응답의 sessionId). 주면 세션이 고정한 정책 버전으로 판정하고, 세션이 발급한 추가 질문의 답만 씁니다. 생략하면 새 판정 세션을 시작합니다.",
  }),
});

export const decisionStatus = z.enum(decisionStatuses);
export const evidence = z.object({
  url: z.string(),
  locator: z.string(),
  authority: z.string().optional(),
  checkedOn: z.iso.date().optional(),
  quote: z.string().optional().meta({
    description:
      "원문 인용문. 연결된 원문 스냅샷에 실제로 있는 문장입니다. 인용이 없는 근거에는 없습니다.",
  }),
  quoteLocation: z.string().optional().meta({
    description: "인용문의 원문 위치(파일·줄 또는 조문 locator)",
  }),
  grade: z.enum(evidenceGrades).optional().meta({
    description:
      "근거 등급. 법률(LAW) > 정령(CABINET_ORDER) > 성령(MINISTERIAL_ORDINANCE) > 告示·통지(NOTICE) > 안내문(GUIDANCE) > 참고(REFERENCE)",
  }),
  translation: z.string().optional().meta({
    description: "인용문의 한국어 번역",
  }),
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

const requiredProcedure = z.object({
  type: z.enum(requiredProcedureTypes),
  guidance: z.string(),
  basis: z.array(z.object({ ruleId: z.string(), evidence: z.array(evidence) })),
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
  requiredProcedures: z.array(requiredProcedure),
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

/** 추가 질문의 답이 지켜야 하는 제약. Input Registry 필드의 제약을 품목에 맞게 채운 값이다. */
export const followUpQuestionConstraints = z.object({
  unit: z.string().optional().meta({ description: "quantity 답의 단위" }),
  exclusiveMinimum: z
    .number()
    .optional()
    .meta({ description: "quantity 답이 넘어야 하는 값(초과)" }),
  values: z
    .array(z.string())
    .optional()
    .meta({ description: "enum 답에서 고를 수 있는 값" }),
});

/** 판정 엔진이 적용 기준과 Input Registry 필드에서 만든 추가 질문 하나(ADR-0008) */
export const followUpQuestion = z.object({
  questionId: z.string().meta({
    description:
      "품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`. 정책 버전이 바뀌어도 같습니다.",
  }),
  fieldId: z.string().meta({ description: "Input Registry의 필드 ID" }),
  kind: z.enum(inputFieldKinds),
  medicationId: z.uuid().nullable().meta({
    description:
      "질문이 딸린 품목의 ID. 여행 전체 질문(예: 입국 예정일)이면 null입니다.",
  }),
  ruleIds: z.array(z.string()),
  unit: z.string().optional().meta({
    description:
      "quantity 질문의 단위(constraints.unit과 같음). 기존 FE 호환을 위해 함께 줍니다.",
  }),
  constraints: followUpQuestionConstraints,
  state: z.enum(followUpQuestionStates),
  prompt: z.string(),
});

/**
 * 조회 기록에 저장된 추가 질문. Input Registry 이전(#280)에 저장된 기록의 질문은
 * `kind`가 `TRAVELER_DAILY_DOSE`이고 `fieldId`·`constraints`가 없다.
 */
export const storedFollowUpQuestion = followUpQuestion.extend({
  fieldId: followUpQuestion.shape.fieldId.optional(),
  kind: z.union([z.enum(inputFieldKinds), z.literal(travelerDailyDoseKind)]),
  constraints: followUpQuestionConstraints.optional(),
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
  sessionId: z.uuid().optional().meta({
    description:
      "판정 세션 ID(ADR-0010). 판정 응답(POST /api/assessments)에만 있고 조회 기록 스냅샷에는 없습니다. 추가 질문에 답해 다시 판정할 때 요청의 sessionId로 보냅니다.",
  }),
});
