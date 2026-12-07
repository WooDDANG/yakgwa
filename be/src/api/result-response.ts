import type { Response } from "express";
import type { z } from "zod";
import type { Result } from "../services/result.js";
import {
  failureResponse,
  type FailureIssue,
  type FailureName,
} from "./failures.js";

/** Service 결과 또는 요청 검증 실패. 검증 실패만 필드별 상세(issues)를 가진다. */
type HttpResult<T, Failure extends FailureName = FailureName> =
  Result<T, Failure> | { ok: false; failure: Failure; issues: FailureIssue[] };

/** 요청 값을 검증한다. 실패하면 필드별 상세와 함께 주어진 실패 이름을 돌려준다. */
export function parseOr<T, Failure extends FailureName>(
  schema: z.ZodType<T>,
  value: unknown,
  failure: Failure
): HttpResult<T, Failure> {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : {
        ok: false,
        failure,
        issues: parsed.error.issues.map(({ path, message }) => ({
          path: path.filter((key) => typeof key !== "symbol"),
          message,
        })),
      };
}

/** 성공 값은 JSON으로, 실패는 실패 결과 표의 상태와 오류 본문으로 보낸다. */
export function sendResult<T>(response: Response, result: HttpResult<T>) {
  if (result.ok) {
    response.json(result.value);
    return;
  }
  const { status, body } = failureResponse(
    result.failure,
    "issues" in result ? result.issues : undefined,
    "detail" in result ? result.detail : undefined
  );
  response.status(status).json(body);
}

/**
 * 경로가 낼 수 있는 실패 목록에 묶은 `sendResult`.
 * 목록에 없는 실패를 보내면 타입 검사가 실패하므로, 같은 목록으로 만든 OpenAPI 오류 응답이 실제 응답을 빠뜨리지 않는다.
 */
export function resultSender<const Listed extends readonly FailureName[]>(
  listed: Listed
) {
  void listed;
  return <T>(response: Response, result: HttpResult<T, Listed[number]>) =>
    sendResult(response, result);
}
