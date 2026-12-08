import { z } from "zod";
import {
  maintenanceInputKinds,
  maintenanceStages,
  maintenanceStatuses,
  maintenanceTargets,
} from "../entity/maintenance-run.js";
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

export const maintenanceRunDetailResult = z.object({
  ...runFields,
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
  };
}
