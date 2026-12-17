import { z } from "zod";
import { assessmentCoverage, assessmentScope } from "./assessment.dto.js";

const policyReferenceSource = z.object({
  id: z.string(),
  authority: z.string(),
  url: z.string(),
  checkedOn: z.string(),
});

const policyNoticeInfo = z.object({
  policyVersion: z.string(),
  reviewedOn: z.string(),
  medicationDataVersion: z.string(),
  disclaimer: z.string(),
  coverage: assessmentCoverage,
  scope: assessmentScope,
});

export const sourcesResult = z.object({
  sources: z.array(policyReferenceSource),
  policy: policyNoticeInfo,
});

export type SourcesResponse = z.infer<typeof sourcesResult>;
