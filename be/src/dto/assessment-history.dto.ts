import { z } from "zod";
import {
  assessmentRequest,
  assessmentResult,
  decisionStatus,
} from "./assessment.dto.js";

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
/** 재조회에 쓰는 당시 요청 입력. 판정 요청에서 목적지를 뺀 나머지와 같다. */
export const historyInput = assessmentRequest.omit({ destination: true });
export const historyDetail = historySnapshot.extend({ input: historyInput });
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
