// BE 유지보수 실행 조회 응답(`GET /api/maintenance-runs`, `GET /api/maintenance-runs/:runId`)의 형태를 따른다.
export type RunStatus = "QUEUED" | "RUNNING" | "DONE" | "ERROR";
export type RunResult = "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED";
export type RunStage =
  | "CHECKING_SOURCES"
  | "ROUTING"
  | "RESEARCHING"
  | "BASELINE"
  | "DATA_PATCH"
  | "CODE_PATCH"
  | "VALIDATING"
  | "EVALUATING";
export type RunInputKind =
  | "scenario"
  | "official_sources"
  | "check_result"
  | "deltas"
  | "deltas_v2"
  | "revalidation";
export type RunTarget = "backend" | "demo";

export type MaintenanceRunSummary = {
  runId: string;
  status: RunStatus;
  result: RunResult | null;
  inputKind: RunInputKind | null;
  target: RunTarget | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  eventCount: number;
  latestStage: RunStage | null;
};

export type MaintenanceRunEvent = {
  seq: number;
  at: string;
  stage: RunStage;
  message: string;
};

export type MaintenanceRunDetail = MaintenanceRunSummary & {
  events: MaintenanceRunEvent[];
};

export type MaintenanceRunList = { runs: MaintenanceRunSummary[] };
