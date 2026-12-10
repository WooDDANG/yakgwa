import { z } from "zod";
import {
  countryCodePattern,
  destinationClassTargets,
} from "../entity/destination-class.js";
import { regulationFile } from "../entity/policy-source.js";
import {
  deltaEvidence,
  jsonValue,
  nonEmptyText,
  regulationId,
  removalBasis,
  sha256,
} from "./regulation-delta.dto.js";

/**
 * Canonical Regulation Delta 3.0.0(#500, ADR-0018). 파일·기준 커밋·시행일 대신 현재 정책의 안정 ID,
 * 상태 해시, 변경 전 값으로 변경을 나타낸다. 후보와 이전 값은 현재 정책(`GET /internal/current-policy`)의
 * 규정·성분군 모양 그대로다. 상태 해시·변경 전 값·근거 대조는 BE(`loaders/current-policy-delta.ts`)가 본다.
 */
export const policyDeltaContractVersion = "3.0.0";

export const currentRegulation = z.strictObject({
  regulationId,
  countryCode: z.string().regex(countryCodePattern),
  direction: z.enum(["IMPORT", "EXPORT"]),
  targetType: z.enum([
    "ALL",
    "INGREDIENTS",
    "MEDICATION_CLASS",
    "DESTINATION_CLASS",
  ]),
  targetMedicationClass: z.enum(["OTC", "PRESCRIPTION"]).nullable(),
  targetDestinationClass: z.enum(destinationClassTargets).nullable(),
  ingredientGroupName: nonEmptyText.nullable(),
  targetIngredientIds: z.array(nonEmptyText),
  ruleType: nonEmptyText,
  parameters: z.record(z.string(), z.unknown()),
  nextActions: regulationFile.shape.nextActions.unwrap().nullable(),
  evidence: z
    .array(
      regulationFile.shape.evidence.element.safeExtend({
        sourceSha256: sha256,
      })
    )
    .min(1),
});

const currentGroup = z.strictObject({
  ingredients: z.array(nonEmptyText).min(1),
});

const shared = {
  contractVersion: z.literal(policyDeltaContractVersion),
  id: nonEmptyText,
  jurisdiction: z.string().regex(countryCodePattern),
  regulatoryArea: z.enum(["CUSTOMS", "PHARMACEUTICAL", "CONTROLLED_SUBSTANCE"]),
  baseStateHash: sha256.meta({
    description: "변경안을 만든 현재 정책의 상태 해시",
  }),
  evidence: z.array(deltaEvidence).min(1),
  unresolvedQuestions: z.array(nonEmptyText),
  hypothetical: z.boolean(),
};

/** 대상 종류(규정·성분군) 하나의 ADD·UPDATE·REMOVE. `path`는 UPDATE가 바꿀 수 있는 위치다. */
function deltas<Kind extends string, Doc extends z.ZodType>(
  kind: Kind,
  document: Doc,
  path: RegExp
) {
  const common = {
    ...shared,
    targetKind: z.literal(kind),
    targetId: nonEmptyText.meta({
      description: "규정 ID나 성분군 이름(ADD면 새로 만들 값)",
    }),
  };
  return z.discriminatedUnion("op", [
    z.strictObject({
      ...common,
      op: z.literal("ADD"),
      proposedChanges: z.tuple([
        z.strictObject({
          path: z.literal(""),
          before: z.null(),
          after: document,
        }),
      ]),
    }),
    z.strictObject({
      ...common,
      op: z.literal("UPDATE"),
      proposedChanges: z
        .array(
          z.strictObject({
            path: z.string().regex(path),
            before: jsonValue,
            after: jsonValue,
          })
        )
        .min(1),
    }),
    z.strictObject({
      ...common,
      op: z.literal("REMOVE"),
      removal: removalBasis("대체하는 규정 ID나 성분군 이름"),
      proposedChanges: z.tuple([
        z.strictObject({
          path: z.literal(""),
          before: document,
          after: z.null(),
        }),
      ]),
    }),
  ]);
}

export const regulationDeltaV3 = z.union([
  deltas(
    "REGULATION",
    currentRegulation,
    /^\/((parameters|nextActions)(\/([^~/]|~[01])*)*|evidence|targetIngredientIds|ingredientGroupName)$/
  ),
  deltas("INGREDIENT_GROUP", currentGroup, /^\/ingredients$/),
]);

export type RegulationDeltaV3 = z.infer<typeof regulationDeltaV3>;
