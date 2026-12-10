import { z } from "zod";
import { parseMaintenanceReport } from "../entity/maintenance-report.js";
import {
  validationKinds,
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceStatuses,
  maintenanceTargets,
} from "../entity/maintenance-run.js";
import {
  applyModes,
  findingKinds,
  notApprovableCodes,
  sourceCheckStatuses,
} from "../entity/maintenance-run-view.js";
import type {
  MaintenanceRunDetail,
  MaintenanceRunSummary,
  SourceVersionView,
} from "../entity/maintenance-run-view.js";

const results = [
  "UNVALIDATED",
  "VALIDATED",
  "NO_CHANGE",
  "ESCALATED",
  "FAILED",
] as const;

const logicTypeName = z.object({
  id: z.string().nullable(),
  nameKo: z.string().nullable(),
});

const logicType = logicTypeName.extend({
  reason: z.string().nullable().meta({
    description: "AI가 쓴 고른 까닭. 검사에서 버렸거나 대응표로 정했으면 null",
  }),
  chosenBy: z.enum(["AI", "MAPPING"]),
  mapped: z.array(logicTypeName),
  mismatch: z.boolean().meta({ description: "AI 선택이 대응표와 다른가" }),
});

const report = z
  .object({
    title: z.string(),
    summary: z.string(),
    changes: z.array(
      z.object({
        id: z.string(),
        previous: z.string().nullable(),
        current: z.string().nullable(),
        status: z.string(),
        route: z.string(),
        reason: z.string().nullable(),
        logicType: logicType.nullable().meta({
          description:
            "표준 로직 유형. 예전 보고서나 정하지 못한 항목은 null, id가 null이면 AI가 '없음'을 골랐다",
        }),
      })
    ),
    policyDiff: z
      .array(
        z.object({
          file: z.string(),
          id: z.string(),
          kind: z.enum(["ADDED", "REMOVED", "MODIFIED"]),
          fields: z.array(
            z.object({
              path: z.string(),
              before: z.unknown(),
              after: z.unknown(),
            })
          ),
        })
      )
      .nullable()
      .meta({
        description:
          "정책 원본 JSON의 필드 단위 전·후. 예전 실행은 null(patchText를 본다)",
      }),
    humanChecks: z.array(z.string()),
    nextStep: z.string(),
  })
  .nullable()
  .meta({
    description:
      "변경 보고서(AI의 report.json). 보고서가 없거나 예전 Markdown이면 null",
  });

const runFields = {
  runId: z.string().meta({ description: "BE가 정한 유지보수 실행 ID" }),
  reviewState: z.enum(["FIX", "REVIEW"]).nullable().meta({
    description:
      "변경 목록으로 정한 배지. REVIEW 검토 필요(하나라도 있으면 우선), FIX 수정 필요, 알 수 없으면 null",
  }),
  title: z.string().nullable().meta({
    description: "변경 보고서의 제목. 없으면 null",
  }),
  status: z.enum(maintenanceStatuses).meta({
    description:
      "실행 상태. QUEUED 대기, RUNNING 실행 중, DONE 끝남(실행 결과가 있다), ERROR 실행 오류",
  }),
  result: z.enum(results).nullable().meta({
    description:
      "DONE인 실행의 실행 결과. UNVALIDATED 수정안 있음(검증을 실행하지 않음), VALIDATED 검증 통과(과거 실행), NO_CHANGE 변경 없음, ESCALATED 수정안 없이 사람에게 넘김, FAILED 검증 실패. 아니면 null",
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
  applyModes: z.array(z.enum(applyModes)).meta({
    description:
      "점검 내역의 변경 구간이 쓴 반영 방식(DATA 데이터 수정, CODE_REQUIRED 코드 수정 필요, CODE_PATCH 코드 수정안). 없으면 빈 배열",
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
      "승인할 수 없는 까닭의 분류. NOT_VALIDATED 검증을 실행하지 않음, VALIDATION_FAILED 검증 실패, GROUND_TRUTH_FAILED 독립 정답 실패, HYPOTHETICAL_RULE 만든 규칙(가상), DEMO_TARGET 데모 대상, DEMO_REQUEST 시연 요청, UNRESOLVED_QUESTIONS 사람이 답할 질문이 남음, NOT_MARKED_APPROVABLE 그 밖에 AI가 승인 가능으로 표시하지 않음. 승인 가능이면 빈 배열",
  }),
  patchText: z.string().meta({
    description:
      "정책 diff(AI의 patch.diff 본문, git apply 형식). 비어 있을 수 있다",
  }),
  report,
  reportText: z.string().nullable().meta({
    description: "예전 Markdown 변경 보고서 본문. report가 있으면 null",
  }),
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
      description: z.string().meta({
        description:
          "변경 전후 판정을 BE가 고정 문구로 풀어 쓴 문장. 같은 값은 늘 같은 문장이다",
      }),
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

const sourceVersion = z.object({
  number: z.number().int().nullable().meta({
    description:
      "출처 안에서 원문 확보 시각 순서로 센 버전 번호(1부터). BE에 없는 스냅샷이면 null",
  }),
  sha256: z.string(),
  capturedAt: z.iso.datetime().nullable(),
  label: z.string().meta({ description: "예: `v4 (1a2b3c4d)`" }),
});

const sourceCheck = z.object({
  sourceId: z.string(),
  authority: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  status: z.enum(sourceCheckStatuses).nullable().meta({
    description:
      "점검기 출처 상태. changed 본문이 바뀜, unchanged 같음, not_modified 서버가 변경 없음으로 답함, noise_only 서식만 달라짐, baseline 처음 저장, error 원문을 가져오지 못함. 점검 내역이 없는 실행은 스냅샷 비교로 정하고 그것도 없으면 null",
  }),
  statusLabel: z
    .string()
    .meta({ description: "상태를 BE가 고정 문구로 푼 문장" }),
  previousVersion: sourceVersion.nullable(),
  currentVersion: sourceVersion.nullable(),
  versionLabel: z
    .string()
    .meta({ description: "예: `v3 → v4`, `v4 그대로`, `v1 처음 저장`" }),
  summary: z.string().nullable().meta({
    description: "이 출처에서 무엇이 바뀌었는지 한국어 한두 문장(AI가 씀)",
  }),
  findings: z.array(
    z.object({
      kind: z.enum(findingKinds),
      kindLabel: z.string(),
      meaningChanged: z.boolean().nullable().meta({
        description:
          "AI가 규정의 뜻이 바뀌었다고 보았는가. 사람 확인으로 넘긴 구간은 null",
      }),
      locator: z.string().nullable(),
      previousText: z.string().nullable(),
      currentText: z.string().nullable(),
      currentTextKo: z
        .string()
        .nullable()
        .meta({ description: "현재 문장의 한국어 번역(AI가 씀)" }),
      reason: z.string().nullable().meta({ description: "분류 이유(AI가 씀)" }),
      applyMode: z.enum(applyModes).nullable().meta({
        description:
          "DATA 정책 데이터 수정, CODE_REQUIRED 엔진에 새 규칙 유형을 더해야 함, CODE_PATCH 정책 코드 수정안(데모 대상)",
      }),
      applyModeLabel: z.string().nullable(),
      changeId: z.string().nullable(),
    })
  ),
});

export const maintenanceRunDetailResult = z.object({
  ...runFields,
  report,
  reportText: z.string().nullable().meta({
    description:
      "수정안이 없는 실행 결과(변경 없음·사람 확인 필요)의 예전 Markdown 변경 보고서. report가 있거나 수정안이 있으면 null(수정안의 보고서는 proposals에 있다)",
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
  sourceChecksOverview: z.string().nullable().meta({
    description:
      "출처 점검을 어디를 점검했고 무엇이 바뀌었는지 문장으로 요약한 것(BE가 고정 문구로 만든다). 점검한 출처가 없으면 null",
  }),
  sourceChecks: z.array(sourceCheck).meta({
    description:
      "공식 출처마다의 점검 내역(변경이 없던 출처 포함). 하네스가 내역을 주지 않은 실행은 비교한 스냅샷만으로 채운다",
  }),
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
    title: run.title,
    reviewState: run.reviewState,
    status: run.status,
    result: run.result,
    inputKind: run.inputKind,
    target: run.target,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    eventCount: run.eventCount,
    latestStage: run.latestStage,
    applyModes: run.applyModes,
  };
}

/** JSON 보고서는 객체로, 예전 Markdown 보고서는 글자 그대로 내린다. */
function toReportResponse(stored: string | null) {
  const parsed = parseMaintenanceReport(stored);
  return { report: parsed, reportText: parsed ? null : stored };
}

function toVersionResponse(version: SourceVersionView | null) {
  return (
    version && {
      ...version,
      capturedAt: version.capturedAt?.toISOString() ?? null,
    }
  );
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
    ...toReportResponse(run.reportText),
    proposals: run.proposals.map(
      ({ summary, validationAttempts, reportText, ...proposal }) => ({
        ...proposal,
        ...toReportResponse(reportText),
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
    sourceChecksOverview: run.sourceChecksOverview,
    sourceChecks: run.sourceChecks.map((check) => ({
      ...check,
      previousVersion: toVersionResponse(check.previousVersion),
      currentVersion: toVersionResponse(check.currentVersion),
    })),
    revalidates: run.revalidates,
  };
}
