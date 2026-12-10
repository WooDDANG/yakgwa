import type {
  MaintenanceEvent,
  MaintenanceInputKind,
  MaintenanceResult,
  MaintenanceStage,
  MaintenanceStatus,
  MaintenanceTarget,
  ValidationKind,
} from "./maintenance-run.js";

/**
 * 누구나 읽는 시연 화면에 보여 주는 유지보수 실행의 상태(#400). 시작한 관리자·승인 가능 표시처럼
 * 관리자 화면에 속한 값은 싣지 않는다.
 */
export interface MaintenanceRunSummary {
  /** 변경 보고서의 제목. 보고서가 없거나 예전 Markdown이면 null */
  title: string | null;
  /** 보고서의 변경 목록으로 정한 배지. REVIEW 검토 필요, FIX 수정 필요, 알 수 없으면 null */
  reviewState: "FIX" | "REVIEW" | null;
  id: string;
  status: MaintenanceStatus;
  result: MaintenanceResult | null;
  inputKind: MaintenanceInputKind | null;
  target: MaintenanceTarget | null;
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  eventCount: number;
  /** 가장 나중에 남은 단계 이벤트의 단계. 이벤트가 없으면 null이다. */
  latestStage: MaintenanceStage | null;
  /** 점검 내역의 변경 구간이 쓴 반영 방식(고정 순서, 중복 없음). 점검 내역이 없으면 빈 배열 */
  applyModes: ApplyMode[];
}

/** 판정 상태 코드(GLOSSARY.md). AI가 준 값이라 알 수 없는 문자열일 수 있어 그대로 둔다. */
export type DecisionCode = string;

/** 수정안이 다루는 규정 변경 하나(Delta의 요약) */
export interface ProposalChange {
  id: string;
  op: string | null;
  targetRuleId: string | null;
  summaryKo: string | null;
  /** UPDATE가 판정을 엄격하게(stricter) 하는지 완화하는지(looser) */
  effect: string | null;
}

/** 변경의 공식 근거 문장과 원문 안의 위치 */
export interface ProposalEvidence {
  changeId: string;
  sourceId: string;
  sourceUrl: string | null;
  /** 근거 문장(원문 발췌) */
  excerpt: string;
  /** 원문 안의 위치(`line:<n>`·`row:<key>`). 모르면 null */
  locator: string | null;
  /** 원문 스냅샷의 SHA-256. 원문을 열 수 없으면 null */
  snapshotSha256: string | null;
}

/** 대표 입력의 변경 전후 판정(Shadow Impact Diff) */
export interface ProposalImpact {
  id: string;
  label: string;
  before: DecisionCode | null;
  after: DecisionCode | null;
  changed: boolean;
  /** 판정이 완화됨(승인 전에 꼭 확인) */
  looser: boolean;
  rulesAfter: string[];
  /** 변경 전후 판정을 BE가 고정 문구로 풀어 쓴 문장 */
  description: string;
}

export type HumanCheckKind = "ESCALATION" | "UNRESOLVED_QUESTION" | "RISK";

/** 사람이 확인해야 하는 항목 */
export interface ProposalHumanCheck {
  kind: HumanCheckKind;
  changeId: string | null;
  text: string;
  /** 다시 실행하면 풀릴 수 있는가(ESCALATION만 알 수 있다) */
  retryable: boolean | null;
}

/** 수정안을 승인할 수 없는 까닭의 분류. 문장은 BE가 코드에서 정한다. */
export const notApprovableCodes = [
  "NOT_VALIDATED",
  "VALIDATION_FAILED",
  "GROUND_TRUTH_FAILED",
  "HYPOTHETICAL_RULE",
  "DEMO_TARGET",
  "DEMO_REQUEST",
  "UNRESOLVED_QUESTIONS",
  "NOT_MARKED_APPROVABLE",
] as const;
export type NotApprovableCode = (typeof notApprovableCodes)[number];

export interface ProposalGroundTruth {
  source: string;
  total: number;
  failed: number;
  /** 치명적 과소판정 수 */
  under: number;
  /** 검사를 하지 못했는가(까닭 문장은 싣지 않는다) */
  couldNotRun: boolean;
  cases: {
    id: string;
    label: string;
    expect: DecisionCode;
    got: DecisionCode | null;
    ok: boolean;
    under: boolean;
  }[];
}

/** AI의 `proposal.json`에서 화면에 보여 줄 부분만 꺼낸 것 */
export interface ProposalSummary {
  changes: ProposalChange[];
  evidence: ProposalEvidence[];
  impact: ProposalImpact[];
  humanChecks: ProposalHumanCheck[];
  groundTruth: ProposalGroundTruth | null;
  /** 승인할 수 없는 까닭. 승인 가능이면 비어 있다. */
  notApprovable: NotApprovableCode[];
}

export interface ProposalValidationView {
  kind: ValidationKind;
  startedAt: Date;
  finishedAt: Date | null;
  passed: boolean | null;
  /** CODE_PATCH·실제 BE 대상 SANDBOX의 대상 변경 ID */
  delta: string | null;
  /** CODE_PATCH의 시도 순번 */
  attempt: number | null;
}

/** 수정안 버전 하나(저장된 그대로, `proposalJson`은 아직 읽지 않았다) */
export interface StoredProposalVersion {
  version: number;
  baselineCommitSha: string;
  approvable: boolean;
  proposalJson: unknown;
  patchText: string;
  reportText: string;
  validationAttempts: ProposalValidationView[];
  /** 이 수정안을 다시 검증한 실행 ID(오래된 것부터) */
  revalidatedByRunIds: string[];
}

export interface ProposalVersionView extends Omit<
  StoredProposalVersion,
  "proposalJson"
> {
  summary: ProposalSummary;
}

/** 실행이 공식 출처 확인에서 비교한 원문 스냅샷 */
export interface RunSnapshotView {
  sourceId: string;
  sourceUrl: string;
  role: "PREVIOUS" | "CURRENT";
  sha256: string;
  capturedAt: Date;
}

/** 출처 문서와 BE에 저장된 그 원문 스냅샷(확보 시각이 오래된 것부터). 버전 번호를 매기는 데 쓴다. */
export interface SourceDocumentView {
  id: string;
  authority: string;
  url: string;
  snapshots: { sha256: string; capturedAt: Date }[];
}

/** 출처 점검 상태(contracts/source-check-summary.schema.json의 status) */
export const sourceCheckStatuses = [
  "changed",
  "unchanged",
  "not_modified",
  "noise_only",
  "baseline",
  "error",
] as const;
export type SourceCheckStatus = (typeof sourceCheckStatuses)[number];

/** 바뀐 구간의 분류(contracts/source-check-summary.schema.json의 kind) */
export const findingKinds = [
  "NEW_RULE",
  "VALUE_CHANGED",
  "RULE_REMOVED",
  "WORDING_ONLY",
  "NOT_A_RULE",
  "NEEDS_REVIEW",
] as const;
export type FindingKind = (typeof findingKinds)[number];

/** 바뀐 구간을 정책에 반영하는 방식 */
export const applyModes = ["DATA", "CODE_REQUIRED", "CODE_PATCH"] as const;
export type ApplyMode = (typeof applyModes)[number];

/** 원문 스냅샷 하나를 출처 안의 버전 번호로 가리킨 것 */
export interface SourceVersionView {
  /** 출처 안에서 확보 시각 순서로 센 번호(1부터). BE에 없는 스냅샷이면 null */
  number: number | null;
  sha256: string;
  capturedAt: Date | null;
  /** 예: `v4 (1a2b3c4d)` */
  label: string;
}

/** 바뀐 구간 하나 */
export interface SourceCheckFinding {
  kind: FindingKind;
  kindLabel: string;
  /** AI가 규정의 뜻이 바뀌었다고 보았는가. 사람에게 넘긴 구간은 null */
  meaningChanged: boolean | null;
  locator: string | null;
  previousText: string | null;
  currentText: string | null;
  /** 현재 문장의 한국어 번역 */
  currentTextKo: string | null;
  reason: string | null;
  applyMode: ApplyMode | null;
  applyModeLabel: string | null;
  changeId: string | null;
}

/** 실행이 공식 출처 하나를 점검한 내역 */
export interface SourceCheckView {
  sourceId: string;
  authority: string | null;
  sourceUrl: string | null;
  /** 하네스가 점검 내역을 주지 않은 실행은 스냅샷 비교로 정하고, 그것도 없으면 null */
  status: SourceCheckStatus | null;
  statusLabel: string;
  previousVersion: SourceVersionView | null;
  currentVersion: SourceVersionView | null;
  /** 예: `v3 → v4`, `v4 그대로` */
  versionLabel: string;
  summary: string | null;
  findings: SourceCheckFinding[];
}

/** 이 실행이 다시 검증하는 원래 수정안 */
export interface RevalidatedProposalRef {
  runId: string;
  version: number;
}

export interface StoredMaintenanceRun extends MaintenanceRunSummary {
  /** 오래된 것부터 */
  events: (MaintenanceEvent & { seq: number })[];
  /** 수정안이 없는 실행 결과(변경 없음·사람 확인 필요)의 변경 보고서. 수정안이 있으면 null */
  reportText: string | null;
  proposals: StoredProposalVersion[];
  snapshots: RunSnapshotView[];
  revalidates: RevalidatedProposalRef | null;
  /** AI의 출처 점검 내역 원문(아직 읽지 않았다). 없으면 null */
  sourceChecksJson: unknown;
  /** 이 실행의 스냅샷과 점검 내역에 나온 출처 문서 */
  sourceDocuments: SourceDocumentView[];
}

export interface MaintenanceRunDetail extends Omit<
  StoredMaintenanceRun,
  "proposals" | "sourceChecksJson" | "sourceDocuments"
> {
  proposals: ProposalVersionView[];
  sourceChecks: SourceCheckView[];
  /** 출처 점검을 "어디를 점검했고 무엇이 바뀌었는지" 문장으로 요약한 것. 점검한 출처가 없으면 null */
  sourceChecksOverview: string | null;
}
