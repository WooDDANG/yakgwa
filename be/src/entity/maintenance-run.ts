/**
 * 유지보수 실행(MaintenanceRun)의 값과 형태. 값 목록은 `contracts/maintenance-run.schema.json`과
 * `patch-request.schema.json`이 정하고, 같은 값을 `tests/maintenance-run.test.ts`가 계약 파일과 맞춰 본다.
 */
export const maintenanceInputKinds = [
  "scenario",
  "official_sources",
  "check_result",
  "deltas",
  "deltas_v2",
  "revalidation",
] as const;
export type MaintenanceInputKind = (typeof maintenanceInputKinds)[number];

export const maintenanceTargets = ["backend", "demo"] as const;
export type MaintenanceTarget = (typeof maintenanceTargets)[number];

export const maintenanceStages = [
  "CHECKING_SOURCES",
  "ROUTING",
  "RESEARCHING",
  "BASELINE",
  "DATA_PATCH",
  "CODE_PATCH",
  "VALIDATING",
  "EVALUATING",
] as const;
export type MaintenanceStage = (typeof maintenanceStages)[number];

export const maintenanceStatuses = [
  "QUEUED",
  "RUNNING",
  "DONE",
  "ERROR",
] as const;
export type MaintenanceStatus = (typeof maintenanceStatuses)[number];
export type MaintenanceResult =
  "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED";

/** 끝난 실행의 상태. 끝난 실행은 더 바뀌지 않는다. */
export const isFinished = (status: MaintenanceStatus) =>
  status === "DONE" || status === "ERROR";

export interface MaintenanceEvent {
  at: Date;
  stage: MaintenanceStage;
  message: string;
}

/** AI가 `GET /runs/{id}`로 알려 준 실행 전체 중 BE가 저장하는 부분 */
export interface HarnessRun {
  runId: string;
  status: MaintenanceStatus;
  inputKind: MaintenanceInputKind;
  target: MaintenanceTarget | null;
  result: MaintenanceResult | null;
  approvable: boolean | null;
  errorMessage: string | null;
  finishedAt: Date | null;
  events: MaintenanceEvent[];
}

/** BE가 저장한 유지보수 실행의 상태 */
export interface MaintenanceRunState {
  id: string;
  status: MaintenanceStatus;
  result: MaintenanceResult | null;
  approvable: boolean | null;
  inputKind: MaintenanceInputKind | null;
  target: MaintenanceTarget | null;
  errorMessage: string | null;
  startedById: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  eventCount: number;
}

/** 실행 시작 요청에 실을 입력. 지금은 공식 출처 점검만 받고, 출처를 주지 않으면 전부 점검한다. */
export interface MaintenanceInput {
  kind: "official_sources";
  sourceIds?: string[];
}

/** AI에 보내는 실행 시작 요청(`PatchRequest`) 중 BE가 채우는 부분 */
export interface HarnessStartRequest {
  runId: string;
  input: MaintenanceInput;
  baseRelease: string;
  baseCommit: string;
}
