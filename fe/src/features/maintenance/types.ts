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

export type ValidationKind =
  "BASELINE" | "CODE_PATCH" | "SANDBOX" | "GROUND_TRUTH";

/** 판정 상태 코드. AI가 준 값이라 알 수 없는 문자열일 수 있다. */
export type DecisionCode = string;

export type NotApprovableCode =
  | "VALIDATION_FAILED"
  | "GROUND_TRUTH_FAILED"
  | "HYPOTHETICAL_RULE"
  | "DEMO_TARGET"
  | "DEMO_REQUEST"
  | "UNRESOLVED_QUESTIONS"
  | "NOT_MARKED_APPROVABLE";

export type ProposalChange = {
  id: string;
  op: string | null;
  targetRuleId: string | null;
  summaryKo: string | null;
  effect: string | null;
};

export type ProposalEvidence = {
  changeId: string;
  sourceId: string;
  sourceUrl: string | null;
  excerpt: string;
  locator: string | null;
  snapshotSha256: string | null;
};

export type ProposalImpact = {
  id: string;
  label: string;
  before: DecisionCode | null;
  after: DecisionCode | null;
  changed: boolean;
  looser: boolean;
  rulesAfter: string[];
};

export type ProposalHumanCheck = {
  kind: "ESCALATION" | "UNRESOLVED_QUESTION" | "RISK";
  changeId: string | null;
  text: string;
  retryable: boolean | null;
};

export type ProposalGroundTruth = {
  source: string;
  total: number;
  failed: number;
  under: number;
  couldNotRun: boolean;
  cases: {
    id: string;
    label: string;
    expect: DecisionCode;
    got: DecisionCode | null;
    ok: boolean;
    under: boolean;
  }[];
};

export type ValidationAttempt = {
  kind: ValidationKind;
  startedAt: string;
  finishedAt: string | null;
  passed: boolean | null;
  delta: string | null;
  attempt: number | null;
};

export type ProposalVersion = {
  version: number;
  baselineCommitSha: string;
  approvable: boolean;
  notApprovable: NotApprovableCode[];
  patchText: string;
  reportText: string;
  changes: ProposalChange[];
  evidence: ProposalEvidence[];
  impact: ProposalImpact[];
  humanChecks: ProposalHumanCheck[];
  groundTruth: ProposalGroundTruth | null;
  validationAttempts: ValidationAttempt[];
  revalidatedByRunIds: string[];
};

export type RunSnapshot = {
  sourceId: string;
  sourceUrl: string;
  role: "PREVIOUS" | "CURRENT";
  sha256: string;
  capturedAt: string;
};

export type MaintenanceRunDetail = MaintenanceRunSummary & {
  events: MaintenanceRunEvent[];
  /** 수정안이 없는 실행 결과의 변경 보고서. 수정안이 있으면 null이다. */
  reportText: string | null;
  proposals: ProposalVersion[];
  snapshots: RunSnapshot[];
  revalidates: { runId: string; version: number } | null;
};

export type MaintenanceRunList = { runs: MaintenanceRunSummary[] };
