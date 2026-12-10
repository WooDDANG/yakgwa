// BE 유지보수 실행 조회 응답(`GET /api/maintenance-runs`, `GET /api/maintenance-runs/:runId`)의 형태를 따른다.
export type RunStatus = "QUEUED" | "RUNNING" | "DONE" | "ERROR";
export type RunResult =
  "UNVALIDATED" | "VALIDATED" | "NO_CHANGE" | "ESCALATED" | "FAILED";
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
  /** AI 변경 보고서의 제목. 없으면 null */
  title: string | null;
  status: RunStatus;
  result: RunResult | null;
  inputKind: RunInputKind | null;
  target: RunTarget | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  latestStage: RunStage | null;
  /** 변경 구간이 쓴 반영 방식. 점검 내역이 없으면 빈 배열 */
  applyModes: ApplyMode[];
  reviewState?: "FIX" | "REVIEW" | null;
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
  | "NOT_VALIDATED"
  | "VALIDATION_FAILED"
  | "GROUND_TRUTH_FAILED"
  | "HYPOTHETICAL_RULE"
  | "DEMO_TARGET"
  | "DEMO_REQUEST"
  | "UNRESOLVED_QUESTIONS"
  | "NOT_MARKED_APPROVABLE";

export type ProposalChange = {
  id: string;
  summaryKo: string | null;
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
};

export type ProposalHumanCheck = {
  changeId: string | null;
  text: string;
  retryable: boolean | null;
};

export type ProposalGroundTruth = {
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
  passed: boolean | null;
  delta: string | null;
  attempt: number | null;
};

export type LogicTypeName = { id: string | null; nameKo: string | null };

export type LogicType = LogicTypeName & {
  reason: string | null;
  chosenBy: "AI" | "MAPPING";
  mapped: LogicTypeName[];
  mismatch: boolean;
};

export type PolicyDiffFile = {
  file: string;
  id: string;
  kind: "ADDED" | "REMOVED" | "MODIFIED";
  fields: { path: string; before: unknown; after: unknown }[];
};

export type MaintenanceReport = {
  title: string;
  summary: string;
  changes: {
    id: string;
    previous: string | null;
    current: string | null;
    status: string;
    route: string;
    reason: string | null;
    logicType?: LogicType | null;
  }[];
  policyDiff?: PolicyDiffFile[] | null;
  humanChecks: string[];
  nextStep: string;
};

export type ProposalVersion = {
  version: number;
  baselineCommitSha: string;
  approvable: boolean;
  notApprovable: NotApprovableCode[];
  patchText: string;
  report: MaintenanceReport | null;
  /** 예전 Markdown 보고서. report가 있으면 null */
  reportText: string | null;
  changes: ProposalChange[];
  evidence: ProposalEvidence[];
  impact: ProposalImpact[];
  humanChecks: ProposalHumanCheck[];
  groundTruth: ProposalGroundTruth | null;
  validationAttempts: ValidationAttempt[];
  revalidatedByRunIds: string[];
};

/** 출처 점검 상태. 점검 내역이 없는 실행은 null이다. */
export type SourceCheckStatus =
  | "changed"
  | "unchanged"
  | "not_modified"
  | "noise_only"
  | "baseline"
  | "error";

/** 규칙이 바뀐 변경 구간을 정책에 옮기는 방식 */
export type ApplyMode = "DATA" | "CODE_REQUIRED" | "CODE_PATCH";

/** 원문에서 바뀐 한 곳. 상태·분류·반영 방식의 문장은 BE가 만들고 번역·이유는 AI가 쓴다. */
export type SourceFinding = {
  /** AI가 규정의 뜻이 바뀌었다고 보았는가. 사람 확인으로 넘긴 구간은 null */
  meaningChanged: boolean | null;
  locator: string | null;
  previousText: string | null;
  currentText: string | null;
  currentTextKo: string | null;
  reason: string | null;
  applyMode: ApplyMode | null;
  applyModeLabel: string | null;
};

export type SourceCheck = {
  sourceId: string;
  authority: string | null;
  status: SourceCheckStatus | null;
  statusLabel: string;
  /** 예: `v3 → v4`, `v4 그대로` */
  versionLabel: string;
  summary: string | null;
  findings: SourceFinding[];
};

export type MaintenanceRunDetail = MaintenanceRunSummary & {
  events: MaintenanceRunEvent[];
  report: MaintenanceReport | null;
  /** 수정안이 없는 실행 결과의 예전 Markdown 보고서. 수정안이 있으면 null이다. */
  reportText: string | null;
  proposals: ProposalVersion[];
  /** 공식 출처마다의 점검 내역(변경이 없던 출처 포함) */
  sourceChecks: SourceCheck[];
  /** 어디를 점검했고 무엇이 바뀌었는지 요약한 문장. 점검한 출처가 없으면 null */
  sourceChecksOverview: string | null;
  revalidates: { runId: string; version: number } | null;
};

export type MaintenanceRunList = { runs: MaintenanceRunSummary[] };
