import { z } from "zod";
import { decisionStatus, evidence } from "./assessment.dto.js";
import { medicationSummary } from "./medication-search.dto.js";

export const medicationDetailParams = z.object({ medicationId: z.uuid() });
const countrySummary = z.object({
  countryCode: z.string(),
  countryName: z.string(),
  status: decisionStatus,
  displayLabel: z.string(),
  conditions: z.array(
    z.object({
      maximum: z.string(),
      unit: z.string(),
      onExceed: z.enum(["PROHIBITED", "APPROVAL_REQUIRED"]),
      ingredients: z.array(z.string()),
    })
  ),
  evidence: z.array(evidence),
});

export const medicationDetailResult = medicationSummary.extend({
  policyVersion: z.string(),
  reviewedOn: z.iso.date(),
  disclaimer: z.string(),
  medicationClass: z.enum(["OTC", "PRESCRIPTION"]),
  approvedDosage: z.string().nullable(),
  countrySummaries: z.object({
    noRestrictionOrConditional: z.array(
      countrySummary.extend({ summary: z.string() })
    ),
    restricted: z.array(countrySummary.extend({ reason: z.string() })),
    undetermined: z.array(countrySummary.extend({ summary: z.string() })),
  }),
  recentUpdates: z.array(
    z.object({
      updatedAt: z.iso.date(),
      countryCode: z.string(),
      summary: z.string(),
      sourceAuthority: z.string().nullable(),
      sourceUrl: z.string(),
    })
  ),
});

export type MedicationDetailResponse = z.infer<typeof medicationDetailResult>;
