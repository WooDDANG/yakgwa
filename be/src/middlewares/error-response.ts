import type { ErrorRequestHandler, RequestHandler } from "express";
import { internalError, invalidRequest, notFound } from "../api/errors.js";
import { failures } from "../api/failures.js";

// body-parser가 붙이는 HTTP 상태 중 따로 구분해 알리는 것은 실패 결과 표의 전용 오류 코드로 옮긴다.
const clientErrors = new Map<number, { code: string }>(
  [failures.payload_too_large, failures.unsupported_media_type].map(
    ({ status, code }) => [status, { code }]
  )
);

export const notFoundResponse: RequestHandler = (_request, response) => {
  response.status(404).json(notFound);
};

// body-parser 등이 이미 정한 4xx 클라이언트 오류 상태. 그 밖의 값은 서버 오류로 본다.
function clientErrorStatus(error: unknown) {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return null;
  }
  const { status } = error;
  return typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 400 &&
    status < 500
    ? status
    : null;
}

export const errorResponse: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  next
) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  const status = clientErrorStatus(error);
  if (status !== null) {
    // 요청 중단·잘못된 압축 본문처럼 클라이언트 원인인 오류는 원래 상태를 유지한다.
    response.status(status).json(clientErrors.get(status) ?? invalidRequest);
    return;
  }
  // 스택과 내부 오류 메시지는 응답에 싣지 않고, 요청 로그에만 오류 객체로 남긴다.
  response.err =
    error instanceof Error
      ? error
      : new Error("처리되지 않은 오류", { cause: error });
  response.status(500).json(internalError);
};
