import { z } from "zod";

export const invalidMedicationId = { code: "INVALID_MEDICATION_ID" } as const;
export const medicationNotFound = { code: "MEDICATION_NOT_FOUND" } as const;
export const historyNotFound = { code: "HISTORY_NOT_FOUND" } as const;
export const historyUnavailable = {
  code: "ASSESSMENT_HISTORY_UNAVAILABLE",
} as const;
export const invalidHistoryQuery = { code: "INVALID_HISTORY_QUERY" } as const;
export const invalidSearchQuery = { code: "INVALID_SEARCH_QUERY" } as const;
export const invalidAssessmentRequest = {
  code: "INVALID_ASSESSMENT_REQUEST",
} as const;
export const unsupportedMedication = {
  code: "UNSUPPORTED_MEDICATION",
} as const;
export const policyReleaseUnavailable = {
  code: "POLICY_RELEASE_UNAVAILABLE",
} as const;

// 어느 경로에서든 날 수 있는 공통 오류. 본문은 오류 코드 하나만 담는다.
// INVALID_REQUEST는 요청 중단·잘못된 압축 본문처럼 경로별 코드가 없는 4xx 클라이언트 오류다.
export const invalidRequest = { code: "INVALID_REQUEST" } as const;
export const payloadTooLarge = { code: "PAYLOAD_TOO_LARGE" } as const;
export const unsupportedMediaType = {
  code: "UNSUPPORTED_MEDIA_TYPE",
} as const;
export const notFound = { code: "NOT_FOUND" } as const;
export const internalError = { code: "INTERNAL_ERROR" } as const;
export const unauthorized = { code: "UNAUTHORIZED" } as const;

export const invalidSearchQueryError = z.strictObject({
  code: z.literal(invalidSearchQuery.code),
});
export const policyReleaseUnavailableError = z.strictObject({
  code: z.literal(policyReleaseUnavailable.code),
});
export const assessmentError = z.union([
  z.strictObject({
    code: z.literal(invalidAssessmentRequest.code),
    issues: z
      .array(
        z.object({
          path: z.array(z.union([z.string(), z.number()])),
          message: z.string(),
        })
      )
      .optional(),
  }),
  z.strictObject({ code: z.literal(unsupportedMedication.code) }),
  z.strictObject({ code: z.literal(invalidRequest.code) }),
]);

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
