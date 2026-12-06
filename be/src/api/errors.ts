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
]);
