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
  /** 변경 구간이 쓴 반영 방식. 점검 내역이 없으면 빈 배열 */
  applyModes: ApplyMode[];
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

/** 출처 점검 상태. 점검 내역이 없는 실행은 null이다. */
export type SourceCheckStatus =
  | "changed"
  | "unchanged"
  | "not_modified"
  | "noise_only"
  | "baseline"
  | "error";

export type FindingKind =
  | "NEW_RULE"
  | "VALUE_CHANGED"
  | "RULE_REMOVED"
  | "WORDING_ONLY"
  | "NOT_A_RULE"
  | "NEEDS_REVIEW";

/** 규칙이 바뀐 변경 구간을 정책에 옮기는 방식 */
export type ApplyMode = "DATA" | "CODE_REQUIRED" | "CODE_PATCH";

/** 출처 안에서 원문 확보 시각 순서로 센 버전. BE에 없는 스냅샷이면 number가 null이다. */
export type SourceVersion = {
  number: number | null;
  sha256: string;
  capturedAt: string | null;
  label: string;
};

/** 원문에서 바뀐 한 곳. 상태·분류·반영 방식의 문장은 BE가 만들고 번역·이유는 AI가 쓴다. */
export type SourceFinding = {
  kind: FindingKind;
  kindLabel: string;
  /** AI가 규정의 뜻이 바뀌었다고 보았는가. 사람 확인으로 넘긴 구간은 null */
  meaningChanged: boolean | null;
  locator: string | null;
  previousText: string | null;
  currentText: string | null;
  currentTextKo: string | null;
  reason: string | null;
  applyMode: ApplyMode | null;
  applyModeLabel: string | null;
  changeId: string | null;
};

export type SourceCheck = {
  sourceId: string;
  authority: string | null;
  sourceUrl: string | null;
  status: SourceCheckStatus | null;
  statusLabel: string;
  previousVersion: SourceVersion | null;
  currentVersion: SourceVersion | null;
  /** 예: `v3 → v4`, `v4 그대로` */
  versionLabel: string;
  summary: string | null;
  findings: SourceFinding[];
};

export type MaintenanceRunDetail = MaintenanceRunSummary & {
  events: MaintenanceRunEvent[];
  /** 수정안이 없는 실행 결과의 변경 보고서. 수정안이 있으면 null이다. */
  reportText: string | null;
  proposals: ProposalVersion[];
  snapshots: RunSnapshot[];
  /** 공식 출처마다의 점검 내역(변경이 없던 출처 포함) */
  sourceChecks: SourceCheck[];
  /** 어디를 점검했고 무엇이 바뀌었는지 요약한 문장. 점검한 출처가 없으면 null */
  sourceChecksOverview: string | null;
  revalidates: { runId: string; version: number } | null;
};

export type MaintenanceRunList = { runs: MaintenanceRunSummary[] };
