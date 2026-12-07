import { silentLogger, type Logger } from "../config/logger.js";
import {
  removeExpiredJudgementSessions,
  type JudgementSessionRepository,
} from "../services/judgement-session.js";

/** 만료된 판정 세션을 지우는 주기. 세션 수명(24시간)보다 충분히 짧게 둔다. */
export const judgementSessionCleanupIntervalMs = 60 * 60 * 1000;

/**
 * 주기마다 만료된 판정 세션을 지운다(ADR-0010). 만료된 세션은 지우기 전에도 쓰이지 않으므로
 * 시작 직후에는 지우지 않는다. 타이머는 프로세스 종료를 막지 않으며, 돌려준 함수로 멈추고
 * 진행 중인 정리가 끝나기를 기다린다.
 */
export function scheduleJudgementSessionCleanup(
  repository: Pick<JudgementSessionRepository, "deleteExpired">,
  logger: Logger = silentLogger,
  intervalMs = judgementSessionCleanupIntervalMs
) {
  const run = () =>
    removeExpiredJudgementSessions(repository, new Date(), logger);
  const pending = new Set<Promise<number>>();
  const track = () => {
    const cleanup = run();
    pending.add(cleanup);
    void cleanup.then(() => pending.delete(cleanup));
  };
  const timer = setInterval(track, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await Promise.allSettled(pending);
  };
}
