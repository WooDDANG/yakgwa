import { z } from "zod";
import { failures, type FailureName } from "./failures.js";

// 실패 결과 표로 옮긴 코드는 표에서 가져온다. 나머지 경로를 표로 옮기면(#237) 이 상수들을 정리한다.
const codeOf = <Name extends FailureName>(name: Name) =>
  ({ code: failures[name].code }) as const;

export const invalidMedicationId = { code: "INVALID_MEDICATION_ID" } as const;
export const medicationNotFound = { code: "MEDICATION_NOT_FOUND" } as const;
export const historyNotFound = { code: "HISTORY_NOT_FOUND" } as const;
export const historyUnavailable = codeOf("assessment_history_unavailable");
export const invalidHistoryQuery = { code: "INVALID_HISTORY_QUERY" } as const;
export const invalidSearchQuery = { code: "INVALID_SEARCH_QUERY" } as const;
export const policyReleaseUnavailable = codeOf("policy_release_unavailable");

// 어느 경로에서든 날 수 있는 공통 오류. 본문은 오류 코드 하나만 담는다.
// INVALID_REQUEST는 요청 중단·잘못된 압축 본문처럼 경로별 코드가 없는 4xx 클라이언트 오류다.
export const invalidRequest = codeOf("invalid_request");
export const payloadTooLarge = codeOf("payload_too_large");
export const unsupportedMediaType = codeOf("unsupported_media_type");
export const notFound = { code: "NOT_FOUND" } as const;
export const internalError = { code: "INTERNAL_ERROR" } as const;
export const unauthorized = { code: "UNAUTHORIZED" } as const;

export const invalidSearchQueryError = z.strictObject({
  code: z.literal(invalidSearchQuery.code),
});
export const policyReleaseUnavailableError = z.strictObject({
  code: z.literal(policyReleaseUnavailable.code),
});
export const commonError = z
  .strictObject({
    code: z.enum([
      invalidRequest.code,
      payloadTooLarge.code,
      unsupportedMediaType.code,
      notFound.code,
      internalError.code,
      unauthorized.code,
    ]),
  })
  .meta({
    id: "CommonError",
    description:
      "모든 경로에 공통인 오류 응답입니다. 정의되지 않은 경로는 404 NOT_FOUND, 내부 API 인증 실패는 401 UNAUTHORIZED, 경로별 코드가 없는 4xx 클라이언트 오류(요청 중단, 잘못된 압축 본문 등)는 원래 상태의 INVALID_REQUEST입니다.",
  });

export function errorCodeSchema(error: { code: string }) {
  return z.strictObject({ code: z.literal(error.code) });
}
