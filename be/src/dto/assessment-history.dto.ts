import { z } from "zod";
import { assessmentResult, decisionStatus } from "./assessment.dto.js";

export const historyParams = z.object({ historyId: z.uuid() });
export const historyPosition = historyParams.extend({
  assessedAt: z.iso.datetime(),
});
export const historyQuery = z.object({
  limit: z
    .string()
    .regex(/^\d+$/)
    .pipe(z.coerce.number<string>().int().min(1).max(50))
    .optional(),
  cursor: z
    .string()
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export const historyFields = historyPosition.extend({
  origin: z.literal("KR"),
  destination: z.string().regex(/^[A-Z]{2}$/),
});
export const historySnapshot = assessmentResult.extend(historyFields.shape);
export const historyList = z.object({
  histories: z.array(
    historyFields.extend({
      policyVersion: z.string(),
      thumbnailUrl: z.string().nullable(),
      medicationCount: z.number().int(),
      items: z.array(
        z.object({
          medicationId: z.uuid(),
          productName: z.string(),
          status: decisionStatus,
          displayLabel: z.string(),
        })
      ),
    })
  ),
  nextCursor: z.string().nullable(),
});
