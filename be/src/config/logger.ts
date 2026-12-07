import { AsyncLocalStorage } from "node:async_hooks";
import { pino, type DestinationStream, type Level } from "pino";

export type Logger = pino.Logger;
export type LogLevel = Level | "silent";

/** 요청 하나를 처리하는 동안 남기는 모든 로그 줄에 붙일 요청 식별자 */
export const requestContext = new AsyncLocalStorage<{ reqId: string }>();

/**
 * 구조화 로거. 요청 처리 중에 남긴 줄에는 Service에서 남겼더라도 요청 ID(`reqId`)가 붙는다.
 * 여행자의 입력·쿠키·토큰은 로그 객체로 넘기지 않는 것이 원칙이며,
 * 실수로 넘겨도 남지 않도록 알려진 위치를 한 번 더 가린다.
 */
export function createLogger(level: LogLevel, destination?: DestinationStream) {
  return pino(
    {
      level,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      mixin: () => {
        const context = requestContext.getStore();
        return context ? { reqId: context.reqId } : {};
      },
      redact: {
        paths: [
          "req.headers.cookie",
          'req.headers["x-internal-token"]',
          "req.body",
          "req.query",
          'res.headers["set-cookie"]',
          "sessionId",
        ],
        remove: true,
      },
    },
    destination
  );
}

/** 테스트처럼 로그를 내보내지 않는 곳의 기본 로거 */
export const silentLogger: Logger = createLogger("silent");
