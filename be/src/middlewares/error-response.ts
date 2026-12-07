import type { ErrorRequestHandler, RequestHandler } from "express";
import {
  failureResponse,
  failures,
  type FailureName,
} from "../api/failures.js";
import { sendResult } from "../api/result-response.js";
import { fail } from "../services/result.js";

// body-parser가 붙이는 HTTP 상태 중 따로 구분해 알리는 것은 실패 결과 표의 전용 실패로 보낸다.
const clientFailures = new Map<number, FailureName>(
  (["payload_too_large", "unsupported_media_type"] as const).map((name) => [
    failures[name].status,
    name,
  ])
);

export const notFoundResponse: RequestHandler = (_request, response) => {
  sendResult(response, fail("not_found"));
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
    const failure = clientFailures.get(status);
    if (failure) {
      sendResult(response, fail(failure));
      return;
    }
    // 요청 중단·잘못된 압축 본문처럼 클라이언트 원인인 오류는 실패 결과 표의 대표 상태(400) 대신 원래 상태를 유지한다.
    response.status(status).json(failureResponse("invalid_request").body);
    return;
  }
  // 스택과 내부 오류 메시지는 응답에 싣지 않고, 요청 로그에만 오류 객체로 남긴다.
  response.err =
    error instanceof Error
      ? error
      : new Error("처리되지 않은 오류", { cause: error });
  sendResult(response, fail("internal_error"));
};
