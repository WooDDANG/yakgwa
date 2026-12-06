import { z } from "zod";

export const assessmentRequest = z.strictObject({
  destination: z.string().regex(/^[A-Z]{2}$/),
  medications: z
    .array(
      z.strictObject({
        medicationId: z.uuid(),
        quantity: z
          .number()
          .int()
          .positive()
          .meta({
            maximum: Number.MAX_SAFE_INTEGER,
          })
          .optional(),
        unit: z
          .string()
          .trim()
          .min(1)
          .max(32)
          .meta({
            type: "string",
            description: "앞뒤 공백을 제거한 뒤 길이가 1~32여야 합니다.",
          })
          .optional(),
      })
    )
    .min(1),
});

export const decisionStatus = z.enum([
  "PROHIBITED",
  "UNKNOWN",
  "APPROVAL_REQUIRED",
  "NO_RESTRICTION_FOUND",
]);
export const evidence = z.object({
  url: z.string(),
  locator: z.string(),
  authority: z.string().optional(),
  checkedOn: z.iso.date().optional(),
});

const contribution = z.object({
  medicationId: z.uuid(),
  amount: z.string().nullable(),
  unit: z.string().nullable(),
});

export const assessmentResult = z.object({
  policyVersion: z.string(),
  policyCommitSha: z.string(),
  medicationDataVersion: z.string(),
  reviewedOn: z.iso.date(),
  referenceSources: z.array(evidence),
  medications: z.array(
    z.object({
      medicationId: z.uuid(),
      productName: z.string(),
      medicationDataVersion: z.string(),
      imageUrl: z.string().nullable(),
      status: decisionStatus,
      displayLabel: z.string(),
      reason: z.string(),
      rules: z.array(
        z.object({
          id: z.string(),
          type: z.string(),
          parameters: z.unknown().nonoptional(),
          effectiveFrom: z.iso.date().optional(),
          effectiveTo: z.iso.date().nullable().optional(),
          targetType: z.enum(["ALL", "INGREDIENTS", "MEDICATION_CLASS"]),
          targetMedicationClass: z.enum(["OTC", "PRESCRIPTION"]).nullable(),
          targetIngredientIds: z.array(z.string()),
          evidence: z.array(evidence),
          status: decisionStatus,
          displayLabel: z.string(),
          reason: z.string(),
        })
      ),
      nextAction: z.string(),
    })
  ),
  counts: z.object({
    PROHIBITED: z.number().int(),
    UNKNOWN: z.number().int(),
    APPROVAL_REQUIRED: z.number().int(),
    NO_RESTRICTION_FOUND: z.number().int(),
  }),
  ingredientTotals: z.array(
    z.object({
      whoInn: z.string(),
      amount: z.string().nullable(),
      unit: z.string().nullable(),
      knownSubtotal: z.string().nullable(),
      contributions: z.array(contribution),
    })
  ),
  ingredientDecisions: z.array(
    z.object({
      ruleId: z.string(),
      whoInn: z.string(),
      status: decisionStatus,
      displayLabel: z.string(),
      maximum: z.string(),
      unit: z.string(),
      knownSubtotal: z.string().nullable(),
      contributions: z.array(contribution),
    })
  ),
  questions: z.array(z.unknown()),
  disclaimer: z.string(),
});

export type AssessmentResponse = z.infer<typeof assessmentResult>;
