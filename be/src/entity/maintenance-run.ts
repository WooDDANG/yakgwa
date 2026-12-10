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
  "UNVALIDATED" | "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED";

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
  startedAt: Date;
  finishedAt: Date | null;
  eventCount: number;
  /** 끝난 실행의 산출물(수정안 버전 또는 변경 보고서)을 BE가 저장했는가 */
  outputsStored: boolean;
}

/**
 * 실행 시작 요청에 실을 입력. 지금은 공식 출처 점검만 받고, 출처를 주지 않으면 전부 점검한다.
 * `replayCase`를 주면 공식 URL 대신 AI의 보관본 재생 사례(`ai/checker/replay_cases.toml`)를 재생하는
 * 시연 요청이 된다. 재생을 허용한 AI 서버(`YAKGWA_ALLOW_REPLAY=1`)만 받고, 수정안은 승인할 수 없다.
 */
export interface MaintenanceInput {
  kind: "official_sources";
  sourceIds?: string[];
  replayCase?: string;
}

/** AI에 보내는 실행 시작 요청(`PatchRequest`) 중 BE가 채우는 부분 */
export interface HarnessStartRequest {
  runId: string;
  input: MaintenanceInput;
  baseRelease: string;
  baseCommit: string;
}

/** 수정안이 있는 실행 결과(미검증·검증 통과·검증 실패). 그 밖의 결과에는 변경 보고서만 있다. */
export const hasProposal = (result: MaintenanceResult | null) =>
  result === "UNVALIDATED" || result === "VALIDATED" || result === "FAILED";

export const validationKinds = [
  "BASELINE",
  "CODE_PATCH",
  "SANDBOX",
  "GROUND_TRUTH",
] as const;
export type ValidationKind = (typeof validationKinds)[number];

/** AI `proposal.json`의 `validation_attempts` 항목 하나 */
export interface ProposalValidationAttempt {
  kind: ValidationKind;
  startedAt: Date;
  finishedAt: Date;
  ok: boolean;
  logSha256: string;
  /** AI가 준 항목 그대로(`ValidationAttempt.resultJson`) */
  raw: unknown;
}

/** AI `proposal.json`의 `snapshots` 항목 하나(공식 출처 확인에서 비교한 원문 스냅샷) */
export interface ProposalSnapshot {
  sourceId: string;
  fetchedAt: Date;
  previousHash: string | null;
  newHash: string;
}

/** AI에서 받아 맞춰 본 수정안. 해시는 BE가 받은 본문에서 직접 계산한 값이다. */
export interface ProposalOutput {
  runId: string;
  /** `proposal.json`의 `base_commit`. 대상이 Git에 커밋된 그대로가 아니면 null */
  baseCommit: string | null;
  proposalJson: unknown;
  patchText: string;
  patchSha256: string;
  reportText: string;
  reportSha256: string;
  approvable: boolean;
  snapshots: ProposalSnapshot[];
  validationAttempts: ProposalValidationAttempt[];
  /** AI의 출처 점검 내역 원문. 하네스가 주지 않았으면 null */
  sourceChecksJson: unknown;
}

export interface SnapshotRef {
  sourceId: string;
  sha256: string;
}

/** 수정안을 저장한 결과 */
export type StoreProposalOutcome =
  | "stored"
  /** 이 실행의 수정안이 이미 있어 아무것도 바꾸지 않았다 */
  | "exists"
  | "base_commit_mismatch"
  /** 스냅샷이 BE에도 없고 받아 확인한 목록에도 없다 */
  | "snapshot_unverified"
  | "run_not_found";
