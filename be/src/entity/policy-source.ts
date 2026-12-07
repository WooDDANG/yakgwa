import { z } from "zod";
import { decisionStatuses } from "./decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassTargets,
  type DestinationClassTarget,
} from "./destination-class.js";
import type { NextActions } from "./regulation.js";

const decimal = z
  .union([z.number().nonnegative(), z.string().regex(/^\d+(?:\.\d+)?$/)])
  .transform(String);
const calendarDate = z.iso.date();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmptyText = z.string().trim().min(1);
const medicationClass = z.enum(["OTC", "PRESCRIPTION"]);

/** 판정 상태별 다음 행동 문구. 그 기준이 해당 상태로 판정될 때 보여 준다. */
const nextActions = z.partialRecord(
  z.enum(decisionStatuses),
  nonEmptyText
) satisfies z.ZodType<NonNullable<NextActions>>;

export const releaseFile = z.strictObject({ reviewedOn: calendarDate });

export const medicationFile = z.strictObject({
  catalogSha256: sha256,
  productName: nonEmptyText,
  manufacturer: nonEmptyText.nullish(),
  dosageForm: nonEmptyText.nullish(),
  category: nonEmptyText.nullish(),
  imageUrl: z.url().nullish(),
  medicationClass,
  maxDaily: z.strictObject({ quantity: decimal, unit: nonEmptyText }).nullish(),
  ingredients: z
    .array(
      z.strictObject({
        whoInn: nonEmptyText,
        amount: decimal.nullable(),
        amountUnit: nonEmptyText.nullable(),
        basisQuantity: decimal,
        basisUnit: nonEmptyText,
        percentage: decimal.nullish(),
      })
    )
    .min(1),
  /** 나라 코드 → 목적지 분류. 검토하지 않은 나라는 적지 않는다. */
  destinationClasses: z
    .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
    .optional(),
});

export const sourceFile = z.strictObject({
  authority: nonEmptyText,
  url: z.url(),
  snapshot: z.strictObject({
    sha256,
    capturedAt: z.iso.datetime(),
    location: nonEmptyText,
  }),
});

export const ingredientGroupFile = z.strictObject({
  ingredients: z.array(nonEmptyText).min(1),
});

export const regulationFile = z.strictObject({
  direction: z.enum(["IMPORT", "EXPORT"]),
  effectiveFrom: calendarDate,
  effectiveTo: calendarDate.nullish(),
  target: z.union([
    z.strictObject({ type: z.literal("ALL") }),
    z.strictObject({
      type: z.literal("MEDICATION_CLASS"),
      medicationClass,
    }),
    z.strictObject({
      type: z.literal("INGREDIENTS"),
      ingredients: z.array(nonEmptyText).min(1),
    }),
    z.strictObject({
      type: z.literal("INGREDIENTS"),
      ingredientGroup: nonEmptyText,
    }),
    z.strictObject({
      type: z.literal("DESTINATION_CLASS"),
      destinationClass: z.enum(destinationClassTargets),
    }),
  ]),
  ruleType: nonEmptyText,
  parameters: z.record(z.string(), z.unknown()),
  evidence: z
    .array(z.strictObject({ sourceId: nonEmptyText, locator: nonEmptyText }))
    .min(1),
  nextActions: nextActions.optional(),
});

export type PolicyMedication = z.infer<typeof medicationFile> & {
  itemCode: string;
};
export type PolicySource = z.infer<typeof sourceFile> & { id: string };
export type PolicyRegulation = Omit<
  z.infer<typeof regulationFile>,
  "target"
> & {
  id: string;
  countryCode: string;
  targetType: z.infer<typeof regulationFile>["target"]["type"];
  targetMedicationClass: z.infer<typeof medicationClass> | null;
  targetDestinationClass: DestinationClassTarget | null;
  targetIngredients: string[];
  ingredientGroupName: string | null;
};
export type PolicySourceSet = {
  reviewedOn: string;
  medications: PolicyMedication[];
  sources: PolicySource[];
  regulations: PolicyRegulation[];
};

export interface StoredPolicyRelease {
  id: string;
  policyCommitSha: string;
  reviewedOn: Date;
  creationPath: "INITIAL_SEED" | "CHANGE_PROPOSAL";
  originChangeProposalVersionId: string | null;
  originReviewOutcome: "APPROVED" | "REJECTED";
}

export type StorePolicyRelease = (input: {
  commitSha: string;
  policy: PolicySourceSet;
  environment: string;
}) => Promise<StoredPolicyRelease>;
