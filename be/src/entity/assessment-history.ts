import { z } from "zod";
import {
  followUpQuestionStates,
  inputFieldKinds,
  travelerDailyDoseKind,
  type AssessmentInput,
  type FollowUpQuestion,
} from "./assessment.js";
import type {
  AssessedMedication,
  AssessedRule,
  AssessmentResult,
  AssessmentScope,
  IngredientDecision,
  RequiredProcedure,
} from "./assessment-result.js";
import {
  coverageStatuses,
  regulatoryAreas,
  type AssessmentCoverage,
} from "./coverage.js";
import { decisionStatuses } from "./decision-status.js";
import { destinationClassTargets } from "./destination-class.js";

export const historyPosition = z.object({
  historyId: z.uuid(),
  assessedAt: z.iso.datetime(),
});

export type HistoryPosition = z.output<typeof historyPosition>;

/** 재조회에 쓰는 당시 요청 입력(목적지는 스냅샷에 있다). */
export type HistoryInput = Omit<AssessmentInput, "destination">;

/** 조회 기록으로 저장하는 판정 스냅샷: 당시 정책 버전의 판정 결과와 조회 기록 정보 */
export interface AssessmentSnapshot extends AssessmentResult {
  historyId: string;
  origin: "KR";
  destination: string;
  assessedAt: string;
}

/** 저장 당시의 표시 문구. 표시 문구가 바뀌어도 저장된 기록은 당시 문구를 그대로 쓴다. */
type StoredLabel = { displayLabel: string };

type StoredRule = Omit<AssessedRule, "nextAction" | "displayLabel"> &
  StoredLabel & {
    nextAction?: string | null;
  };

type StoredMedication = Omit<
  AssessedMedication,
  "rules" | "displayLabel" | "requiredProcedures"
> &
  StoredLabel & {
    rules: StoredRule[];
    requiredProcedures?: RequiredProcedure[];
  };

/**
 * 저장된 추가 질문. Input Registry 이전(#280)에 저장된 기록의 질문은
 * `kind`가 `TRAVELER_DAILY_DOSE`이고 `fieldId`·`constraints`가 없다.
 */
export type StoredFollowUpQuestion = Omit<
  FollowUpQuestion,
  "fieldId" | "kind" | "constraints"
> &
  Partial<Pick<FollowUpQuestion, "fieldId" | "constraints">> & {
    kind: FollowUpQuestion["kind"] | typeof travelerDailyDoseKind;
  };

/**
 * 저장된 조회 기록의 판정 스냅샷. 저장 당시 응답을 그대로 돌려주므로,
 * 기준별 다음 행동이나 coverage·적용 범위가 생기기 전에 저장된 기록에는 rules[].nextAction이나
 * coverage·scope가 없을 수 있고, 표시 문구는 저장 당시 문구다.
 */
export interface StoredAssessmentSnapshot extends Omit<
  AssessmentSnapshot,
  "medications" | "ingredientDecisions" | "questions" | "coverage" | "scope"
> {
  coverage?: AssessmentCoverage;
  scope?: AssessmentScope;
  medications: StoredMedication[];
  questions: StoredFollowUpQuestion[];
  ingredientDecisions: (Omit<IngredientDecision, "displayLabel"> &
    StoredLabel)[];
}

// 조회 기록 JSON 열을 읽을 때 쓰는 스키마. 저장 당시 응답을 그대로 돌려주도록
// 알지 못하는 필드도 지우지 않는다(looseObject).
const decisionStatus = z.enum(decisionStatuses);
const contribution = z.looseObject({
  medicationId: z.string(),
  amount: z.string().nullable(),
  unit: z.string().nullable(),
});
const ruleEvidence = z.looseObject({
  url: z.string(),
  locator: z.string(),
  authority: z.string().optional(),
  checkedOn: z.string().optional(),
});
const storedRule = z.looseObject({
  id: z.string(),
  type: z.string(),
  parameters: z.unknown(),
  effectiveFrom: z.string().optional(),
  effectiveTo: z.string().nullable().optional(),
  targetType: z.enum([
    "ALL",
    "INGREDIENTS",
    "MEDICATION_CLASS",
    "DESTINATION_CLASS",
  ]),
  targetMedicationClass: z.enum(["OTC", "PRESCRIPTION"]).nullable(),
  targetDestinationClass: z.enum(destinationClassTargets).nullable().optional(),
  targetIngredientIds: z.array(z.string()),
  evidence: z.array(ruleEvidence),
  status: decisionStatus,
  displayLabel: z.string(),
  reason: z.string(),
  nextAction: z.string().nullable().optional(),
});

/** 저장된 판정 스냅샷(조회 기록 result 열)의 형식 */
export const storedAssessmentSnapshot = z.looseObject({
  historyId: z.uuid(),
  origin: z.literal("KR"),
  destination: z.string(),
  assessedAt: z.string(),
  policyVersion: z.string(),
  policyCommitSha: z.string(),
  medicationDataVersion: z.string(),
  reviewedOn: z.string(),
  referenceSources: z.array(ruleEvidence),
  medications: z.array(
    z.looseObject({
      medicationId: z.string(),
      medicationDataVersion: z.string(),
      productName: z.string(),
      imageUrl: z.string().nullable(),
      status: decisionStatus,
      displayLabel: z.string(),
      reason: z.string(),
      rules: z.array(storedRule),
      nextAction: z.string(),
    })
  ),
  counts: z.record(decisionStatus, z.number()),
  ingredientTotals: z.array(
    z.looseObject({
      whoInn: z.string(),
      amount: z.string().nullable(),
      unit: z.string().nullable(),
      knownSubtotal: z.string().nullable(),
      contributions: z.array(contribution),
    })
  ),
  ingredientDecisions: z.array(
    z.looseObject({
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
  questions: z.array(
    z.looseObject({
      questionId: z.string(),
      fieldId: z.string().optional(),
      kind: z.union([
        z.enum(inputFieldKinds),
        z.literal(travelerDailyDoseKind),
      ]),
      medicationId: z.string(),
      ruleIds: z.array(z.string()),
      unit: z.string().optional(),
      constraints: z
        .looseObject({
          unit: z.string().optional(),
          exclusiveMinimum: z.number().optional(),
          values: z.array(z.string()).optional(),
        })
        .optional(),
      state: z.enum(followUpQuestionStates),
      prompt: z.string(),
    })
  ),
  coverage: z
    .looseObject({
      complete: z.boolean(),
      areas: z.array(
        z.looseObject({
          area: z.enum(regulatoryAreas),
          status: z.enum(coverageStatuses),
          limitation: z.string().nullable(),
        })
      ),
    })
    .optional(),
  scope: z
    .looseObject({ included: z.array(z.string()), excluded: z.string() })
    .optional(),
  disclaimer: z.string(),
}) satisfies z.ZodType<StoredAssessmentSnapshot>;

const questionId = z.string().min(1).max(128);

/**
 * 저장된 당시 요청 입력(조회 기록 input 열)의 형식. 재조회할 때 판정 입력으로 다시 쓰므로
 * 판정 요청 DTO(assessmentRequest)와 같은 제약으로 검증한다.
 */
export const storedAssessmentInput = z.object({
  destination: z.string().regex(/^[A-Z]{2}$/),
  medications: z
    .array(
      z.object({
        medicationId: z.uuid(),
        quantity: z.number().int().positive().optional(),
        unit: z.string().trim().min(1).max(32).optional(),
      })
    )
    .min(1),
  answers: z
    .array(
      z.union([
        z.object({
          questionId,
          value: z.union([
            z.object({
              amount: z.number().positive(),
              unit: z.string().min(1).max(32).optional(),
            }),
            z.boolean(),
            z.string().min(1).max(128),
          ]),
        }),
        z.object({ questionId, dontKnow: z.literal(true) }),
      ])
    )
    .max(100)
    .optional(),
}) satisfies z.ZodType<AssessmentInput>;

/** 조회 기록 상세: 당시 판정 스냅샷과 재조회에 쓰는 당시 요청 입력 */
export type HistoryDetail = StoredAssessmentSnapshot & { input: HistoryInput };

/** 조회 기록 목록의 한 건 */
export interface HistorySummary extends Pick<
  StoredAssessmentSnapshot,
  "historyId" | "origin" | "destination" | "assessedAt" | "policyVersion"
> {
  thumbnailUrl: string | null;
  medicationCount: number;
  items: Pick<
    StoredMedication,
    "medicationId" | "productName" | "status" | "displayLabel"
  >[];
}

type SnapshotJson =
  | string
  | number
  | boolean
  | null
  | readonly SnapshotJson[]
  | { readonly [key: string]: SnapshotJson | undefined };

export interface AssessmentRecordInput {
  sessionId: string;
  userId?: string | null;
  origin: string;
  destination: string;
  policyReleaseId: string;
  traceId: string;
  input: SnapshotJson;
  result: SnapshotJson;
  evidence: SnapshotJson;
}

export interface AssessmentRecord extends AssessmentRecordInput {
  id: string;
  userId: string | null;
  assessedAt: Date;
  deletedAt: Date | null;
}

export interface DebugTrace {
  startedAt: Date;
  durationMs: number;
  outcome: string;
  events: readonly {
    stage: string;
    occurredAt: Date;
    durationMs: number;
    errorCode?: string | null;
  }[];
}

export interface DebugTraceRecord extends Omit<DebugTrace, "events"> {
  traceId: string;
  policyReleaseId: string;
}

export interface DebugTraceDetail extends DebugTraceRecord {
  events: (DebugTrace["events"][number] & { id: string; traceId: string })[];
}
