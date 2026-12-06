import type { ErrorRequestHandler, RequestHandler } from "express";
import {
  internalError,
  notFound,
  payloadTooLarge,
  unsupportedMediaType,
} from "../api/errors.js";

// body-parser가 붙이는 HTTP 상태 중 클라이언트 원인으로 구분해 알리는 것만 오류 코드로 옮긴다.
const clientErrors = new Map<unknown, { code: string }>([
  [413, payloadTooLarge],
  [415, unsupportedMediaType],
]);

export const notFoundResponse: RequestHandler = (_request, response) => {
  response.status(404).json(notFound);
};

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
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? error.status
      : undefined;
  const clientError = clientErrors.get(status);
  if (clientError) {
    response.status(status as number).json(clientError);
    return;
  }
  // 스택과 내부 오류 메시지는 응답에 싣지 않는다.
  response.status(500).json(internalError);
};
