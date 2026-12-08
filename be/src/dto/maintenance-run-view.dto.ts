import { z } from "zod";
import {
  validationKinds,
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceStatuses,
  maintenanceTargets,
} from "../entity/maintenance-run.js";
import { notApprovableCodes } from "../entity/maintenance-run-view.js";
import type {
  MaintenanceRunDetail,
  MaintenanceRunSummary,
} from "../entity/maintenance-run-view.js";

const results = ["VALIDATED", "NO_CHANGE", "ESCALATED", "FAILED"] as const;

const runFields = {
  runId: z.string().meta({ description: "BE가 정한 유지보수 실행 ID" }),
  status: z.enum(maintenanceStatuses).meta({
    description:
      "실행 상태. QUEUED 대기, RUNNING 실행 중, DONE 끝남(실행 결과가 있다), ERROR 실행 오류",
  }),
  result: z.enum(results).nullable().meta({
    description:
      "DONE인 실행의 실행 결과. VALIDATED 검증 통과, NO_CHANGE 변경 없음, ESCALATED 사람 확인 필요, FAILED 검증 실패. 아니면 null",
  }),
  inputKind: z.enum(maintenanceInputKinds).nullable(),
  target: z
    .enum(maintenanceTargets)
    .nullable()
    .meta({ description: "backend 실제 BE 대상, demo 데모 대상" }),
  errorMessage: z
    .string()
    .nullable()
    .meta({ description: "ERROR인 실행의 실행 오류 사유" }),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  eventCount: z.number().int(),
  latestStage: z.enum(maintenanceStages).nullable().meta({
    description: "가장 나중에 남은 단계 이벤트의 단계. 이벤트가 없으면 null",
  }),
};

const maintenanceRunSummary = z.object(runFields);

export const maintenanceRunListResult = z.object({
  runs: z.array(maintenanceRunSummary),
});

const decision = z.string().meta({
  description:
    "판정 상태 코드(NO_RESTRICTION_FOUND, APPROVAL_REQUIRED, PROHIBITED, UNKNOWN). AI가 준 값이라 그 밖의 값이 올 수 있다",
});

const proposalVersion = z.object({
  version: z.number().int().meta({ description: "수정안 버전(1부터)" }),
  baselineCommitSha: z.string().meta({ description: "수정 전 기준 커밋" }),
  approvable: z.boolean().meta({
    description:
      "AI가 승인할 수 있다고 표시했는가. 거짓이면 notApprovable에 까닭이 있다. 이 경로로는 승인할 수 없다",
  }),
  notApprovable: z.array(z.enum(notApprovableCodes)).meta({
    description:
      "승인할 수 없는 까닭의 분류. VALIDATION_FAILED 검증 실패, GROUND_TRUTH_FAILED 독립 정답 실패, HYPOTHETICAL_RULE 만든 규칙(가상), DEMO_TARGET 데모 대상, DEMO_REQUEST 시연 요청, UNRESOLVED_QUESTIONS 사람이 답할 질문이 남음, NOT_MARKED_APPROVABLE 그 밖에 AI가 승인 가능으로 표시하지 않음. 승인 가능이면 빈 배열",
  }),
  patchText: z.string().meta({
    description:
      "정책 diff(AI의 patch.diff 본문, git apply 형식). 비어 있을 수 있다",
  }),
  reportText: z
    .string()
    .meta({ description: "변경 보고서(AI의 report.md 본문, Markdown)" }),
  changes: z.array(
    z.object({
      id: z.string(),
      op: z.string().nullable(),
      targetRuleId: z.string().nullable(),
      summaryKo: z.string().nullable(),
      effect: z.string().nullable().meta({
        description:
          "stricter 판정을 엄격하게, looser 판정을 완화. 모르면 null",
      }),
    })
  ),
  evidence: z.array(
    z.object({
      changeId: z.string(),
      sourceId: z.string(),
      sourceUrl: z.string().nullable().meta({ description: "공식 출처 URL" }),
      excerpt: z.string().meta({ description: "근거 문장(원문 발췌)" }),
      locator: z.string().nullable().meta({
        description:
          "원문 안의 위치(line:<n>, line:<n>-<m>, row:<key>). 모르면 null",
      }),
      snapshotSha256: z.string().nullable().meta({
        description:
          "원문 스냅샷의 SHA-256. 있으면 /api/maintenance-runs/{runId}/snapshots/{sha256}으로 원문을 연다",
      }),
    })
  ),
  impact: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      before: decision.nullable(),
      after: decision.nullable(),
      changed: z.boolean(),
      looser: z
        .boolean()
        .meta({ description: "판정이 완화됨(승인 전에 꼭 확인)" }),
      rulesAfter: z.array(z.string()),
    })
  ),
  humanChecks: z.array(
    z.object({
      kind: z.enum(["ESCALATION", "UNRESOLVED_QUESTION", "RISK"]),
      changeId: z.string().nullable(),
      text: z.string(),
      retryable: z.boolean().nullable(),
    })
  ),
  groundTruth: z
    .object({
      source: z.string(),
      total: z.number().int(),
      failed: z.number().int(),
      under: z.number().int().meta({ description: "치명적 과소판정 수" }),
      couldNotRun: z.boolean(),
      cases: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          expect: decision,
          got: decision.nullable(),
          ok: z.boolean(),
          under: z.boolean(),
        })
      ),
    })
    .nullable()
    .meta({ description: "독립 정답 평가 결과. 평가하지 않았으면 null" }),
  validationAttempts: z.array(
    z.object({
      kind: z.enum(validationKinds).meta({
        description:
          "BASELINE 기준 검증, CODE_PATCH 코드 수정 시도, SANDBOX 샌드박스 전체 검증, GROUND_TRUTH 독립 정답 평가",
      }),
      startedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
      passed: z.boolean().nullable(),
      delta: z.string().nullable(),
      attempt: z.number().int().nullable(),
    })
  ),
  revalidatedByRunIds: z.array(z.string()).meta({
    description: "이 수정안을 다시 검증한 실행 ID(오래된 것부터)",
  }),
});

export const maintenanceRunDetailResult = z.object({
  ...runFields,
  reportText: z.string().nullable().meta({
    description:
      "수정안이 없는 실행 결과(변경 없음·사람 확인 필요)의 변경 보고서. 수정안이 있으면 null이고 보고서는 proposals에 있다",
  }),
  proposals: z.array(proposalVersion).meta({
    description: "수정안 버전(오래된 것부터). 수정안이 없는 실행은 빈 배열",
  }),
  snapshots: z
    .array(
      z.object({
        sourceId: z.string(),
        sourceUrl: z.string(),
        role: z.enum(["PREVIOUS", "CURRENT"]),
        sha256: z.string(),
        capturedAt: z.iso.datetime(),
      })
    )
    .meta({ description: "공식 출처 확인에서 비교한 원문 스냅샷" }),
  revalidates: z
    .object({ runId: z.string(), version: z.number().int() })
    .nullable()
    .meta({ description: "이 실행이 다시 검증하는 원래 수정안" }),
  events: z.array(
    z.object({
      seq: z.number().int(),
      at: z.iso.datetime(),
      stage: z.enum(maintenanceStages),
      message: z.string().meta({ description: "단계의 한국어 메시지" }),
    })
  ),
});

export const maintenanceRunParams = z.object({
  runId: z.string().meta({ description: "유지보수 실행 ID" }),
});

export const maintenanceSnapshotParams = maintenanceRunParams.extend({
  sha256: z
    .string()
    .meta({ description: "원문 스냅샷의 SHA-256(소문자 16진수 64자)" }),
});

export type MaintenanceRunListResponse = z.infer<
  typeof maintenanceRunListResult
>;
export type MaintenanceRunDetailResponse = z.infer<
  typeof maintenanceRunDetailResult
>;

export function toRunSummaryResponse(
  run: MaintenanceRunSummary
): MaintenanceRunListResponse["runs"][number] {
  return {
    runId: run.id,
    status: run.status,
    result: run.result,
    inputKind: run.inputKind,
    target: run.target,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    eventCount: run.eventCount,
    latestStage: run.latestStage,
  };
}

export function toRunDetailResponse(
  run: MaintenanceRunDetail
): MaintenanceRunDetailResponse {
  return {
    ...toRunSummaryResponse(run),
    events: run.events.map(({ seq, at, stage, message }) => ({
      seq,
      at: at.toISOString(),
      stage,
      message,
    })),
    reportText: run.reportText,
    proposals: run.proposals.map(
      ({ summary, validationAttempts, ...proposal }) => ({
        ...proposal,
        notApprovable: summary.notApprovable,
        changes: summary.changes,
        evidence: summary.evidence,
        impact: summary.impact,
        humanChecks: summary.humanChecks,
        groundTruth: summary.groundTruth,
        validationAttempts: validationAttempts.map((attempt) => ({
          ...attempt,
          startedAt: attempt.startedAt.toISOString(),
          finishedAt: attempt.finishedAt?.toISOString() ?? null,
        })),
      })
    ),
    snapshots: run.snapshots.map((snapshot) => ({
      ...snapshot,
      capturedAt: snapshot.capturedAt.toISOString(),
    })),
    revalidates: run.revalidates,
  };
}
