import type { Response } from "express";
import type { z } from "zod";
import type { Result } from "../services/result.js";
import {
  failureResponse,
  type FailureIssue,
  type FailureName,
} from "./failures.js";

/** Service 결과 또는 요청 검증 실패. 검증 실패만 필드별 상세(issues)를 가진다. */
type HttpResult<T> =
  | Result<T, FailureName>
  | { ok: false; failure: FailureName; issues: FailureIssue[] };

/** 요청 값을 검증한다. 실패하면 필드별 상세와 함께 주어진 실패 이름을 돌려준다. */
export function parseOr<T>(
  schema: z.ZodType<T>,
  value: unknown,
  failure: FailureName
): HttpResult<T> {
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
    "issues" in result ? result.issues : undefined
  );
  response.status(status).json(body);
}
