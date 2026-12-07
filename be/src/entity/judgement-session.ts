import type { AssessmentInput } from "./assessment.js";

/** 판정 세션의 수명. 만든 때부터 24시간이 지나면 만료한다(ADR-0010). */
export const judgementSessionLifetimeMs = 24 * 60 * 60 * 1000;

/**
 * 판정 세션(ADR-0010). 첫 판정에서 만들어 그 판정의 정책 버전을 고정하고,
 * 같은 세션의 답변 요청은 세션이 발급한 추가 질문의 답만 판정에 쓴다.
 * 조회 기록을 묶는 브라우저 세션(쿠키 `yakgwa.sid`)과 다르다.
 */
export interface JudgementSession {
  id: string;
  /** 세션이 고정한 정책 버전(PolicyRelease ID) */
  policyVersion: string;
  /** 마지막 판정이 발급한 추가 질문 ID(`<fieldId>:<medicationId>`) */
  issuedQuestionIds: string[];
  /** 마지막 판정에 쓴 입력. 판정 세션 ID는 담지 않는다. */
  lastInput: AssessmentInput;
  expiresAt: Date;
}

/** 판정 세션이 만료됐는지. 만료 시각과 같으면 만료로 본다. */
export function isJudgementSessionExpired(
  session: Pick<JudgementSession, "expiresAt">,
  now: Date
) {
  return session.expiresAt.getTime() <= now.getTime();
}
