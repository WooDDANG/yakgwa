import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { pinoHttp } from "pino-http";
import { requestContext, type Logger } from "../config/logger.js";

/**
 * 요청마다 요청 ID를 정하고, 응답이 끝나면 요청 ID·메서드·경로·상태 코드·처리 시간을 한 줄로 남긴다.
 * 헤더·쿼리 문자열·본문은 직렬화하지 않아 쿠키, 내부 토큰, 검색어, 판정 입력이 로그에 들어가지 않는다.
 */
export function requestLog(logger: Logger): RequestHandler {
  const httpLogger = pinoHttp({
    logger,
    genReqId: (_request, response) => {
      const id = randomUUID();
      response.setHeader("X-Request-Id", id);
      return id;
    },
    serializers: {
      req: (request: { method: string; url: string }) => ({
        method: request.method,
        path: request.url.split("?", 1)[0],
      }),
      res: (response: { statusCode: number }) => ({
        statusCode: response.statusCode,
      }),
    },
    customLogLevel: (_request, response, error) =>
      error || response.statusCode >= 500 ? "error" : "info",
    customSuccessObject: (request, _response, value) => ({
      ...value,
      reqId: request.id,
    }),
    // 5xx 응답에 pino-http가 만드는 대체 오류는 빼고, 처리기가 넘긴 실제 오류(`response.err`)만 남긴다.
    customErrorObject: (request, response, _error, value) => ({
      ...value,
      reqId: request.id,
      err: response.err,
    }),
    customSuccessMessage: () => "요청 처리 완료",
    customErrorMessage: () => "요청 처리 실패",
  });
  return (request, response, next) => {
    httpLogger(request, response, () =>
      requestContext.run({ reqId: String(request.id) }, next)
    );
  };
}

/**
 * 콜백으로 진행하는 미들웨어(세션 저장소 등) 뒤에서 요청 문맥을 다시 잇는다.
 * 외부 드라이버 콜백은 비동기 문맥을 잃을 수 있어, 그 뒤 Service 로그에도 요청 ID가 붙게 한다.
 */
export const resumeRequestContext: RequestHandler = (
  request,
  _response,
  next
) => {
  requestContext.run({ reqId: String(request.id) }, next);
};
