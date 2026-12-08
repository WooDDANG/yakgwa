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
}

export interface MaintenanceRunDetail extends Omit<
  StoredMaintenanceRun,
  "proposals"
> {
  proposals: ProposalVersionView[];
}
