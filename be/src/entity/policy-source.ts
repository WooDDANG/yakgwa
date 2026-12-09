import type { JpReference } from "./jp-reference.js";
import { z } from "zod";
import { decimal } from "./decimal.js";
import { coverageStatuses, type CountryCoverage } from "./coverage.js";
import { decisionStatuses } from "./decision-status.js";
import {
  evidenceQuoteFields,
  hasQuoteFieldsWithoutQuote,
} from "./evidence-quote.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassTargets,
  type DestinationClassTarget,
} from "./destination-class.js";
import {
  classificationCodes,
  psychotropicSchedules,
  type IngredientClassificationList,
} from "./ingredient-classification.js";
import {
  isStereoisomerMethod,
  type IngredientLinkTable,
} from "./ingredient-link.js";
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
  /** 제제 1단위의 총중량(함유 비율의 분모). 질량 단위(mg·g)여야 분모로 쓴다. */
  unitTotal: z.strictObject({ amount: decimal, unit: nonEmptyText }).nullish(),
  ingredients: z
    .array(
      z.strictObject({
        whoInn: nonEmptyText,
        amount: decimal.nullable(),
        amountUnit: nonEmptyText.nullable(),
        basisQuantity: decimal,
        basisUnit: nonEmptyText,
        percentage: decimal.nullish(),
        /** 표시된 염 형태(hydrochloride 등). 염 없이 유리 염기로 표시되면 생략한다. */
        saltForm: nonEmptyText.nullish(),
      })
    )
    .min(1),
  /** 나라 코드 → 목적지 분류. 검토하지 않은 나라는 적지 않는다. */
  destinationClasses: z
    .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
    .optional(),
});

/** 출처 ID. 파일 이름(확장자 제외)이고 영문 소문자, 숫자, `-`만 쓴다. */
export const sourceIdPattern = /^[a-z0-9][a-z0-9-]*$/;
/** 출처 문서의 형식. 변경 점검기가 이 값으로 HTML 본문이나 PDF를 읽는다. */
export const sourceKinds = ["HTML", "PDF"] as const;
/** 출처 문서의 언어(ISO 639-1). */
export const sourceLanguages = ["ja", "en", "ko"] as const;

const sourceSnapshot = z.strictObject({
  sha256,
  capturedAt: z.iso.datetime(),
  location: nonEmptyText,
});

/**
 * 출처 레코드(`sources/<출처 ID>.json`)의 필드. 모든 출처 레코드의 원본은 여기 하나다(ADR-0011).
 * 원문 스냅샷(`snapshot`)이 있으면 규정이 근거로 쓸 수 있는 승인된 출처이고, 없으면 참조 출처다.
 */
const sourceRecordFields = {
  authority: nonEmptyText,
  url: z.url().regex(/^https:\/\//),
  /** 관할 나라 코드. 특정 나라의 법령·기관 자료가 아닌 국제 참조 자료는 `null`이다. */
  jurisdiction: z.string().regex(countryCodePattern).nullable(),
  kind: z.enum(sourceKinds),
  language: z.enum(sourceLanguages),
  snapshot: sourceSnapshot.nullable(),
};

/**
 * 지금 출처 레코드의 형식. 계약 생성(`contracts:generate`)이 작업 트리의 출처 레코드를 모두 이 형식으로
 * 검증해 `contracts/source/catalog.json`을 만든다.
 */
export const sourceRecordFile = z.strictObject(sourceRecordFields);

/**
 * 정책 버전 적재가 읽는 출처 파일의 형식. 이미 적재한 예전 커밋도 다시 읽을 수 있어야 하므로(롤백, ADR-0005)
 * #324 전에 없던 관할·형식·언어는 비워 둘 수 있다. 원문 스냅샷이 없는 참조 출처는 규정의 근거가 될 수 없다.
 */
export const sourceFile = z.strictObject({
  ...sourceRecordFields,
  url: z.url(),
  jurisdiction: sourceRecordFields.jurisdiction.optional(),
  kind: sourceRecordFields.kind.optional(),
  language: sourceRecordFields.language.optional(),
  snapshot: sourceSnapshot.nullish(),
});

export const ingredientGroupFile = z.strictObject({
  ingredients: z.array(nonEmptyText).min(1),
});

/**
 * 규정 근거 한 건. `locator`는 사람이 읽는 위치 설명이고, 나머지는 원문 인용(#450)이다.
 * 인용문(`quote`)은 연결된 원문 스냅샷에 실제로 있어야 한다(적재가 검사한다). 원문 위치·번역·등급은
 * 인용문과 함께 적는다.
 */
const regulationEvidence = z
  .strictObject({
    sourceId: nonEmptyText,
    locator: nonEmptyText,
    ...evidenceQuoteFields,
  })
  .refine((evidence) => !hasQuoteFieldsWithoutQuote(evidence), {
    message:
      "quoteLocation·grade·translation·quoteVerification은 quote와 함께 적어야 함",
  });

/**
 * 성분 분류 목록(`ingredient-classifications/<나라 코드>.json`). WHO INN마다 분류 코드와 근거를 적는다.
 * 향정신성의약품(`P`)은 종별(`schedule`)이 필수이고, 다른 분류에는 종별을 적지 않는다.
 */
export const ingredientClassificationFile = z.strictObject({
  ingredients: z
    .record(
      nonEmptyText,
      z
        .strictObject({
          code: z.enum(classificationCodes),
          schedule: z.enum(psychotropicSchedules).nullish(),
          basis: z
            .array(
              z.strictObject({ sourceId: nonEmptyText, locator: nonEmptyText })
            )
            .min(1),
        })
        .superRefine(({ code, schedule }, ctx) => {
          if ((code === "P") !== (schedule != null))
            ctx.addIssue({
              code: "custom",
              path: ["schedule"],
              message: "P(향정) 분류에만 종별(schedule)을 적는다",
            });
        })
    )
    .refine((ingredients) => Object.keys(ingredients).length > 0, {
      message: "성분이 하나 이상 필요함",
    }),
});

/**
 * 성분 연결표(`ingredient-links/<나라 코드>.json`). 식약처 원료코드(M코드)를 일본 규제 목록의 물질에 잇고,
 * 행마다 연결 방법을 적는다(ADR-0015). 물질 ID는 규제 지식 DB의 `substances.substance_id`다.
 */
const linkedSubstance = z.strictObject({
  listId: nonEmptyText,
  categories: z.array(
    z.enum(["N", "N_DEEMED", "P", "S", "SRM", "C", "O", "DS"])
  ),
  scheduleCode: z.enum(psychotropicSchedules).nullable(),
  namesJa: z.array(nonEmptyText),
  namesEn: z.array(nonEmptyText),
});
const ingredientLink = z.strictObject({
  substanceId: z.number().int().positive(),
  method: nonEmptyText,
  matchKey: nonEmptyText,
  interpretation: z.boolean(),
});
export const ingredientLinkFile = z
  .strictObject({
    substances: z.record(z.string().regex(/^[1-9]\d*$/), linkedSubstance),
    ingredients: z.record(
      z.string().regex(/^M\d{6}$/),
      z.strictObject({
        nameKr: nonEmptyText,
        nameEn: nonEmptyText.nullable(),
        baseNameEn: nonEmptyText.nullable(),
        nameEnMethod: nonEmptyText,
        links: z.array(ingredientLink).min(1),
      })
    ),
  })
  .superRefine(({ substances, ingredients }, ctx) => {
    for (const [mCode, { links }] of Object.entries(ingredients)) {
      const seen = new Set<number>();
      links.forEach((link, index) => {
        const path = ["ingredients", mCode, "links", index];
        if (!Object.hasOwn(substances, String(link.substanceId)))
          ctx.addIssue({
            code: "custom",
            path: [...path, "substanceId"],
            message: `물질 ${link.substanceId}가 substances에 없음`,
          });
        if (seen.has(link.substanceId))
          ctx.addIssue({
            code: "custom",
            path: [...path, "substanceId"],
            message: `물질 ${link.substanceId} 연결이 중복됨`,
          });
        seen.add(link.substanceId);
        if (link.interpretation !== isStereoisomerMethod(link.method))
          ctx.addIssue({
            code: "custom",
            path: [...path, "interpretation"],
            message:
              "광학 이성질체(stereoisomer_*) 방법으로 이은 연결만 해석(interpretation)이다",
          });
      });
    }
  }) satisfies z.ZodType<IngredientLinkTable>;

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
  evidence: z.array(regulationEvidence).min(1),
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
  /** 나라 코드 → 성분 분류 목록. 목록이 없는 나라는 분류 단계를 적용하지 않는다. */
  classifications: Record<string, IngredientClassificationList>;
  /** 나라 코드 → 식약처 원료코드 → 일본 규제 목록 물질 연결표(ADR-0015). */
  ingredientLinks: Record<string, IngredientLinkTable>;
  /** 일본 참조 데이터(#458). 파일이 없는 정책 원본은 null이다. */
  jpReference: JpReference | null;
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
