import { z } from "zod";

const policyReferenceSource = z.object({
  id: z.string(),
  authority: z.string(),
  url: z.string(),
  checkedOn: z.string(),
});

export const sourcesResult = z.object({
  sources: z.array(policyReferenceSource),
});

export type SourcesResponse = z.infer<typeof sourcesResult>;
