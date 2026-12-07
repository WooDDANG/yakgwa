import { z } from "zod";
import { decimal } from "./decimal.js";
import { coverageStatuses, type CountryCoverage } from "./coverage.js";
import { decisionStatuses } from "./decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassTargets,
  type DestinationClassTarget,
} from "./destination-class.js";
import type { ActivePolicyRelease } from "./policy-release.js";
import type { NextActions } from "./regulation.js";

const calendarDate = z.iso.date();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmptyText = z.string().trim().min(1);
const medicationClass = z.enum(["OTC", "PRESCRIPTION"]);

/** 판정 상태별 다음 행동 문구. 그 기준이 해당 상태로 판정될 때 보여 준다. */
const nextActions = z.partialRecord(
  z.enum(decisionStatuses),
  nonEmptyText
) satisfies z.ZodType<NonNullable<NextActions>>;

/** 한 나라의 영역별 coverage. 세 영역을 모두 적어야 한다. */
const coverageStatus = z.enum(coverageStatuses);
const countryCoverage = z.strictObject({
  CUSTOMS: coverageStatus,
  PHARMACEUTICAL: coverageStatus,
  CONTROLLED_SUBSTANCE: coverageStatus,
}) satisfies z.ZodType<CountryCoverage>;

export const releaseFile = z.strictObject({
  reviewedOn: calendarDate,
  /** 나라 코드 → 영역별 coverage. 적지 않은 나라는 모든 영역이 UNSUPPORTED다. */
  coverage: z
    .record(z.string().regex(countryCodePattern), countryCoverage)
    .optional(),
});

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
  /** 나라 코드 → 영역별 coverage */
  coverage: Record<string, CountryCoverage>;
  medications: PolicyMedication[];
  sources: PolicySource[];
  regulations: PolicyRegulation[];
};

/**
 * 정책 버전을 어디에 쓰는가. 초기 자료는 서비스 환경에서 바로 활성화하고, 수정안으로 만든 정책 버전은
 * 원본 수정안 버전만 기록하고 활성화하지 않는다(반영 작업이 세대를 확인해 활성 전환한다, ADR-0005).
 */
export type PolicyReleaseTarget =
  | { environment: string; changeProposalVersionId?: undefined }
  | { changeProposalVersionId: string; environment?: undefined };

export type StorePolicyRelease = (
  input: {
    commitSha: string;
    policy: PolicySourceSet;
  } & PolicyReleaseTarget
) => Promise<ActivePolicyRelease>;
