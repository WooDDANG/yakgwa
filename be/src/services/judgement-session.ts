import { silentLogger, type Logger } from "../config/logger.js";
import type { AssessmentInput, FollowUpAnswer } from "../entity/assessment.js";
import type { JudgementSession } from "../entity/judgement-session.js";
import { currentQuestionId } from "../policies/input-registry.js";

/** 판정 세션 Service가 저장소에 요구하는 계약 */
export interface JudgementSessionRepository {
  /** 없는 세션은 null이다. 만료 여부는 Service가 판단한다. */
  find(id: string): Promise<JudgementSession | null>;
  create(session: JudgementSession): Promise<void>;
  /** 마지막 판정의 정책 버전·발급한 질문·입력을 바꾼다. 만료 시각은 그대로 둔다. */
  update(
    id: string,
    change: Pick<
      JudgementSession,
      "policyVersion" | "issuedQuestionIds" | "lastInput"
    >
  ): Promise<void>;
  /** 만료 시각이 now 이하인 세션을 지우고 지운 개수를 돌려준다. */
  deleteExpired(now: Date): Promise<number>;
}

/** 질문 ID를 비교할 때 쓰는 키. 품목 ID(UUID)의 대소문자와 예전 질문 ID를 맞춘다. */
function questionKey(questionId: string) {
  return currentQuestionId(questionId).toLowerCase();
}

/**
 * 판정 세션이 발급한 추가 질문의 답만 남긴다. 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)의
 * 답은 지금의 질문 ID로 바꿔 비교한다. 목적지가 세션의 마지막 판정과 다르면 발급한 질문이
 * 그 목적지의 질문이 아니므로 답을 모두 버린다.
 */
export function issuedAnswers(
  session: Pick<JudgementSession, "issuedQuestionIds" | "lastInput">,
  input: AssessmentInput
): FollowUpAnswer[] | undefined {
  if (input.answers === undefined) return undefined;
  if (session.lastInput.destination !== input.destination) return [];
  const issued = new Set(session.issuedQuestionIds.map(questionKey));
  return input.answers.filter(({ questionId }) =>
    issued.has(questionKey(questionId))
  );
}

/** 만료된 판정 세션을 지운다. 실패해도 다음 주기에 다시 지우므로 오류를 던지지 않는다. */
export async function removeExpiredJudgementSessions(
  repository: Pick<JudgementSessionRepository, "deleteExpired">,
  now: Date,
  logger: Logger = silentLogger
) {
  try {
    const removed = await repository.deleteExpired(now);
    logger.debug({ removed }, "만료된 판정 세션 정리 완료");
    return removed;
  } catch (error) {
    logger.warn({ err: error }, "만료된 판정 세션을 지우지 못했습니다");
    return 0;
  }
}
