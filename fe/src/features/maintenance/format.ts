import type {
  ApplyMode,
  DecisionCode,
  MaintenanceRunSummary,
  NotApprovableCode,
  ValidationKind,
  RunInputKind,
  RunStage,
  RunTarget,
} from "./types";

// 용어집(GLOSSARY.md)의 표기를 그대로 쓴다.
export type Outcome =
  | "QUEUED"
  | "RUNNING"
  | "DONE"
  | "NO_CHANGE"
  | "ESCALATED"
  | "UNVALIDATED"
  | "VALIDATED"
  | "FAILED"
  | "ERROR";

/** 실행 상태와 실행 결과를 합친, 화면에서 구분해 보여 주는 다섯 결과와 진행 상태 */
export function outcomeOf({
  status,
  result,
  reviewState,
}: Pick<MaintenanceRunSummary, "status" | "result" | "reviewState">): Outcome {
  if (status !== "DONE" || !result) return status;
  // 수정안이 있든 없든 배지는 변경 목록을 따른다(저장 값은 그대로다)
  if (result === "UNVALIDATED" || result === "ESCALATED") {
    if (reviewState === "REVIEW") return "ESCALATED";
    if (reviewState === "FIX") return "UNVALIDATED";
  }
  return result;
}

export const outcomeLabels: Record<Outcome, string> = {
  QUEUED: "대기",
  RUNNING: "실행 중",
  DONE: "끝남",
  NO_CHANGE: "변경 없음",
  ESCALATED: "검토 필요",
  UNVALIDATED: "수정 필요",
  VALIDATED: "검증 통과",
  FAILED: "검증 실패",
  ERROR: "실행 오류",
};

export const outcomeDescriptions: Record<Outcome, string> = {
  QUEUED: "AI가 점검을 시작하기를 기다리고 있어요.",
  RUNNING: "AI가 공식 출처를 점검하고 있어요.",
  DONE: "끝났지만 실행 결과가 기록되지 않았어요.",
  NO_CHANGE: "공식 출처에서 반영할 규정 변경을 찾지 못했어요.",
  ESCALATED: "사람이 검토해야 하는 규정 변경이 있어요.",
  UNVALIDATED:
    "고쳐야 하는 규정 변경이 있어요. 검증은 실행하지 않았으니 내용을 직접 확인해야 해요.",
  VALIDATED: "AI가 만든 수정안이 검증을 통과했어요.",
  FAILED: "AI가 만든 수정안이 검증이나 독립 정답 평가를 통과하지 못했어요.",
  ERROR:
    "점검이 끝까지 실행되지 못했어요. 검증 실패와 달리 환경을 고친 뒤 다시 실행해야 해요.",
};

export const stageLabels: Record<RunStage, string> = {
  CHECKING_SOURCES: "공식 출처 점검",
  ROUTING: "변경 분류",
  RESEARCHING: "근거 찾기",
  BASELINE: "기준 검증",
  DATA_PATCH: "데이터 수정",
  CODE_PATCH: "코드 수정",
  VALIDATING: "전체 검증",
  EVALUATING: "독립 정답 평가",
};

export const inputKindLabels: Record<RunInputKind, string> = {
  scenario: "시험 시나리오",
  official_sources: "공식 출처 점검",
  check_result: "점검 결과",
  deltas: "규정 변경 목록",
  deltas_v2: "규정별 변경 목록",
  revalidation: "기준 커밋 재검증",
};

export const targetLabels: Record<RunTarget, string> = {
  backend: "실제 BE 대상",
  demo: "데모 대상",
};

export const validationKindLabels: Record<ValidationKind, string> = {
  BASELINE: "기준 검증",
  CODE_PATCH: "코드 수정 시도",
  SANDBOX: "샌드박스 전체 검증",
  GROUND_TRUTH: "독립 정답 평가",
};

export const notApprovableLabels: Record<NotApprovableCode, string> = {
  NOT_VALIDATED: "검증을 실행하지 않은 수정안이에요.",
  VALIDATION_FAILED: "전체 검증이나 독립 정답 평가를 통과하지 못했어요.",
  GROUND_TRUTH_FAILED:
    "독립 정답 평가에서 기대 판정과 다른 결과가 나왔거나 평가를 하지 못했어요.",
  HYPOTHETICAL_RULE:
    "만든 규칙(가상)으로 된 변경이라 실제 정책으로 승인할 수 없어요.",
  DEMO_TARGET: "데모 대상의 수정안이라 승인할 수 없어요.",
  DEMO_REQUEST: "시연 요청으로 만든 수정안이라 승인할 수 없어요.",
  UNRESOLVED_QUESTIONS: "사람이 답해야 할 질문이 남아 있어요.",
  NOT_MARKED_APPROVABLE: "AI가 이 수정안을 승인 가능으로 표시하지 않았어요.",
};

// 용어집(GLOSSARY.md)의 판정 상태 표기. 모르는 값은 원문 그대로 보인다.
const decisionLabels: Record<string, string> = {
  NO_RESTRICTION_FOUND: "확인 범위 내 제한 미발견",
  APPROVAL_REQUIRED: "사전 승인·서류 필요",
  PROHIBITED: "반입 금지",
  UNKNOWN: "판단 보류",
};

export const decisionLabel = (code: DecisionCode | null) =>
  code === null
    ? "판정 없음"
    : Object.hasOwn(decisionLabels, code)
      ? decisionLabels[code]
      : code;

/** `http(s)` 주소만 링크로 연다. 그 밖의 형식은 글자로만 보인다. */
export const isWebUrl = (value: string) => /^https?:\/\//i.test(value);

export function isInProgress({
  status,
}: Pick<MaintenanceRunSummary, "status">) {
  return status === "QUEUED" || status === "RUNNING";
}

const dateTime = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium",
  timeStyle: "medium",
});

export const formatDateTime = (value: string) =>
  dateTime.format(new Date(value));

/** 진행 중인 실행을 다시 읽는 간격(밀리초) */
export const pollIntervalMs = 3000;

/** 반영 방식 배지의 문구와 색. 실행 목록과 출처 점검이 같이 쓴다. */
export const applyModeBadges: Record<
  ApplyMode,
  { label: string; tone: string }
> = {
  DATA: { label: "데이터 수정", tone: "bg-mint text-teal" },
  CODE_REQUIRED: {
    label: "코드 수정 필요",
    tone: "bg-caution-bg text-caution",
  },
  CODE_PATCH: { label: "코드 수정안", tone: "bg-danger-bg text-danger" },
};
