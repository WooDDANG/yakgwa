import { z } from "zod";
import { createAssessmentHistoryRepository } from "./assessment-history.js";
import { createDebugRepository } from "./debug.js";
import { createPolicyOperationsRepository } from "./policy-operations.js";
import { createMaintenanceRunViewRepository } from "./maintenance-run-view.js";
import { createJudgementSessionRepository } from "./judgement-session.js";
import { silentLogger, type Logger } from "../config/logger.js";
import { evidenceQuoteFields } from "../entity/evidence-quote.js";
import type { Prisma } from "../generated/prisma/client.js";
import { createPrisma } from "./prisma.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import {
  toAssessmentMedication,
  toAssessmentRule,
  type MedicationView,
  type RuleView,
} from "../entity/assessment-input.js";
import {
  coverageStatuses,
  regulatoryAreas,
  type CountryCoverage,
} from "../entity/coverage.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import {
  inRegulationOrder,
  type DestinationRegulations,
  type NextActions,
} from "../entity/regulation.js";
import {
  classificationCodes,
  psychotropicSchedules,
  type IngredientClassificationList,
} from "../entity/ingredient-classification.js";
import { decisionStatuses } from "../entity/decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  type DestinationClassesByCountry,
} from "../entity/destination-class.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { MedicationDetailData } from "../entity/medication-detail.js";

// regulation_version.next_actions JSON. 적재기가 검증해 넣지만, 읽을 때도 형식을 확인한 뒤 좁힌다.
const storedNextActions = z
  .partialRecord(z.enum(decisionStatuses), z.string())
  .nullable() satisfies z.ZodType<NextActions>;
// policy_release.classification_json. 나라 코드 → (WHO INN → 분류). 적재기가 검증해 넣지만 읽을 때도 확인한다.
const storedClassifications = z
  .record(
    z.string(),
    z.record(
      z.string(),
      z.strictObject({
        code: z.enum(classificationCodes),
        schedule: z.enum(psychotropicSchedules).nullable(),
        basis: z.array(
          z.strictObject({ sourceId: z.string(), locator: z.string() })
        ),
      })
    )
  )
  .nullable() satisfies z.ZodType<Record<
  string,
  IngredientClassificationList
> | null>;
// medication_version.destination_classes JSON. 나라 코드 → 목적지 분류.
const storedDestinationClasses = z
  .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
  .nullable() satisfies z.ZodType<DestinationClassesByCountry | null>;

const storedIngredient = z.object({
  whoInn: z.string(),
  amount: z.string().nullable(),
  amountUnit: z.string().nullable(),
  basisQuantity: z.string(),
  basisUnit: z.string(),
  percentage: z.string().nullable().optional(),
  saltForm: z.string().nullable().optional(),
});
const storedIngredients = z.array(storedIngredient);

const storedTargetIngredients = z.array(z.string());

const storedEvidence = z.array(
  z.object({
    sourceId: z.string(),
    sourceSnapshotId: z.string(),
    locator: z.string(),
    // 원문 인용(#450). 이 필드가 생기기 전에 적재한 규정 버전에는 없다.
    // 읽을 때는 인용 필드가 어긋나도 판정 전체를 막지 않고 그 필드만 뺀다(쓸 때 검사한다).
    quote: evidenceQuoteFields.quote.catch(undefined),
    quoteLocation: evidenceQuoteFields.quoteLocation.catch(undefined),
    grade: evidenceQuoteFields.grade.catch(undefined),
    translation: evidenceQuoteFields.translation.catch(undefined),
    quoteVerification: evidenceQuoteFields.quoteVerification.catch(undefined),
  })
);

const storedCoverage = z.record(
  z.string(),
  z.partialRecord(z.enum(regulatoryAreas), z.enum(coverageStatuses))
);

/** DB의 날짜 값을 판정에 쓰는 UTC 날짜 문자열(`YYYY-MM-DD`)로 바꾼다. */
function toUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toIngredientStrengths(
  ingredientsJson: Prisma.JsonValue
): MedicationSearchResult["strengths"] {
  return storedIngredients
    .parse(ingredientsJson)
    .sort((a, b) => a.whoInn.localeCompare(b.whoInn))
    .map(({ whoInn, amount, amountUnit, basisQuantity, basisUnit }) => ({
      whoInn,
      amount,
      amountUnit,
      basisQuantity,
      basisUnit,
    }));
}

function releaseRegulations(destination?: string) {
  return {
    where: {
      regulationVersion: { countryCode: destination, direction: "IMPORT" },
    },
    // 판정 엔진이 읽는 순서는 regulationOrder가 정한다. 조회도 같은 순서(규정 ID 순)로 받는다.
    orderBy: [
      { regulationVersion: { regulationId: "asc" } },
      { regulationVersionId: "asc" },
    ],
    select: {
      regulationVersion: true,
    },
  } as const satisfies Prisma.PolicyRelease$regulationsArgs;
}

type RegulationVersion = Prisma.ReleaseRegulationGetPayload<
  Pick<ReturnType<typeof releaseRegulations>, "select">
>["regulationVersion"];

type SourceMeta = { id: string; url: string; authority: string };

/**
 * 정책 버전의 규정을 판정 엔진이 읽는 순서(규정 ID 순)로 늘어놓는다. DB 정렬 규칙에 기대지 않도록
 * 조회 뒤에 다시 정렬한다. 격리 판정 실행도 같은 순서를 쓴다(`inRegulationOrder`).
 */
function regulationOrder<T extends { regulationVersion: RegulationVersion }>(
  regulations: readonly T[]
): T[] {
  return inRegulationOrder(regulations, ({ regulationVersion }) => ({
    regulationId: regulationVersion.regulationId,
    versionId: regulationVersion.id,
  }));
}

/** 규정 버전 행에서 판정 입력 매핑(`entity/assessment-input.ts`)이 받는 기준 view를 만든다. */
function toRuleView(
  rule: RegulationVersion,
  sourcesById: ReadonlyMap<string, SourceMeta>
): RuleView {
  const evidence = storedEvidence.parse(rule.evidenceJson).map((item) => {
    const doc = sourcesById.get(item.sourceId);
    if (!doc) {
      throw new Error(`규정 근거의 출처 문서(${item.sourceId})를 찾지 못함`);
    }
    return {
      sourceId: doc.id,
      locator: item.locator,
      url: doc.url,
      authority: doc.authority,
      quote: item.quote,
      quoteLocation: item.quoteLocation,
      grade: item.grade,
      translation: item.translation,
      quoteVerification: item.quoteVerification,
    };
  });
  return {
    id: rule.id,
    ruleType: rule.ruleType,
    parameters: rule.parameters,
    effectiveFrom: toUtcDate(rule.effectiveFrom),
    effectiveTo: rule.effectiveTo ? toUtcDate(rule.effectiveTo) : null,
    targetType: rule.targetType,
    targetMedicationClass: rule.targetMedicationClass,
    targetDestinationClass: rule.targetDestinationClass,
    targetIngredientIds: storedTargetIngredients.parse(
      rule.targetIngredientsJson
    ),
    evidence,
    nextActions: storedNextActions.parse(rule.nextActions),
  };
}

/** 품목 버전 행에서 판정 입력 매핑이 받는 품목 view를 만든다. */
function toMedicationView(
  medication: Prisma.MedicationVersionGetPayload<Record<string, never>>
): MedicationView {
  return {
    medicationDataVersion: medication.id,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    dosageForm: medication.dosageForm,
    maxDaily:
      medication.maxDailyQuantity && medication.maxDailyUnit
        ? {
            quantity: medication.maxDailyQuantity,
            unit: medication.maxDailyUnit,
          }
        : null,
    unitTotal:
      medication.unitTotalAmount && medication.unitTotalUnit
        ? {
            amount: medication.unitTotalAmount,
            unit: medication.unitTotalUnit,
          }
        : null,
    destinationClasses: storedDestinationClasses.parse(
      medication.destinationClasses
    ),
    ingredients: storedIngredients
      .parse(medication.ingredientsJson)
      .map((item) => ({
        ingredientId: item.whoInn,
        whoInn: item.whoInn,
        amount: item.amount,
        amountUnit: item.amountUnit,
        basisQuantity: item.basisQuantity,
        basisUnit: item.basisUnit,
        percentage: item.percentage ?? null,
        saltForm: item.saltForm ?? null,
      })),
  };
}

export function createMysqlRepository(
  databaseUrl: string,
  logger: Logger = silentLogger
) {
  const prisma = createPrisma(databaseUrl, [
    { level: "query", emit: "event" },
    { level: "warn", emit: "event" },
  ]);
  // 파라미터(세션 ID·판정 입력 등)는 남기지 않고, 자리표시자가 든 SQL과 소요 시간만 debug로 남긴다.
  prisma.$on("query", ({ query, duration }) => {
    logger.debug({ sql: query, durationMs: duration }, "DB 쿼리 실행");
  });
  prisma.$on("warn", ({ message }) => {
    logger.warn({ prisma: message }, "DB 클라이언트 경고");
  });

  async function loadSourcesFor(
    regulations: readonly { regulationVersion: RegulationVersion }[]
  ): Promise<Map<string, SourceMeta>> {
    const sourceIds = [
      ...new Set(
        regulations.flatMap(({ regulationVersion }) =>
          storedEvidence
            .parse(regulationVersion.evidenceJson)
            .map(({ sourceId }) => sourceId)
        )
      ),
    ];
    if (sourceIds.length === 0) return new Map();
    const docs = await prisma.sourceDocument.findMany({
      where: { id: { in: sourceIds } },
      select: { id: true, url: true, authority: true },
    });
    return new Map(docs.map((doc) => [doc.id, doc]));
  }

  return {
    history: createAssessmentHistoryRepository(prisma),
    debug: createDebugRepository(prisma),
    judgementSessions: createJudgementSessionRepository(prisma),
    operations: createPolicyOperationsRepository(prisma),
    maintenanceRunViews: createMaintenanceRunViewRepository(prisma),
    async findLatestRelease(): Promise<ActivePolicyRelease | null> {
      return prisma.policyRelease.findFirst({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, policyCommitSha: true },
      });
    },
    async loadDestinationRegulations(
      releaseId: string
    ): Promise<DestinationRegulations | null> {
      const release = await prisma.policyRelease.findUnique({
        where: { id: releaseId },
        select: {
          reviewedOn: true,
          regulations: {
            where: { regulationVersion: { direction: "IMPORT" } },
            select: {
              regulationVersion: {
                select: {
                  countryCode: true,
                  effectiveFrom: true,
                  effectiveTo: true,
                },
              },
            },
          },
        },
      });
      if (!release) return null;
      return {
        reviewedOn: toUtcDate(release.reviewedOn),
        regulations: release.regulations.map(({ regulationVersion }) => ({
          countryCode: regulationVersion.countryCode,
          effectiveFrom: toUtcDate(regulationVersion.effectiveFrom),
          effectiveTo:
            regulationVersion.effectiveTo &&
            toUtcDate(regulationVersion.effectiveTo),
        })),
      };
    },
    async loadAssessments(
      releaseId: string,
      medicationIds: readonly string[],
      destination: string
    ): Promise<AssessmentBatch | null> {
      const release = await prisma.policyRelease.findUnique({
        where: { id: releaseId },
        select: {
          policyCommitSha: true,
          reviewedOn: true,
          coverageJson: true,
          classificationJson: true,
          regulations: releaseRegulations(destination),
          medications: {
            where: { medicationId: { in: [...medicationIds] } },
            select: {
              medicationId: true,
              medicationVersion: true,
            },
          },
        },
      });
      if (!release) return null;
      const reviewedOn = toUtcDate(release.reviewedOn);
      const sourcesById = release.medications.length
        ? await loadSourcesFor(release.regulations)
        : new Map<string, SourceMeta>();
      const allCoverage = storedCoverage.parse(release.coverageJson);
      const destinationCoverage = (allCoverage[destination] ??
        {}) as Partial<CountryCoverage>;
      return {
        policy: {
          policyVersion: releaseId,
          policyCommitSha: release.policyCommitSha,
          reviewedOn,
          coverage: destinationCoverage,
          ingredientClassificationList:
            storedClassifications.parse(release.classificationJson)?.[
              destination
            ] ?? null,
          rules: release.medications.length
            ? regulationOrder(release.regulations).map(
                ({ regulationVersion }) =>
                  toAssessmentRule(
                    toRuleView(regulationVersion, sourcesById),
                    reviewedOn
                  )
              )
            : [],
        },
        medications: new Map(
          release.medications.map(({ medicationId, medicationVersion }) => [
            medicationId.toLowerCase(),
            toAssessmentMedication(
              toMedicationView(medicationVersion),
              destination
            ),
          ])
        ),
      };
    },
    async loadMedicationDetail(
      releaseId: string,
      medicationId: string
    ): Promise<MedicationDetailData | "medication_not_found"> {
      const entry = await prisma.releaseMedication.findUnique({
        where: {
          policyReleaseId_medicationId: {
            policyReleaseId: releaseId,
            medicationId,
          },
        },
        select: {
          medicationVersion: {
            include: {
              catalogEntry: { select: { approvedDosage: true } },
            },
          },
          policyRelease: {
            select: {
              policyCommitSha: true,
              reviewedOn: true,
              regulations: releaseRegulations(),
            },
          },
        },
      });
      if (!entry) return "medication_not_found" as const;
      const { medicationVersion, policyRelease } = entry;
      const reviewedOn = toUtcDate(policyRelease.reviewedOn);
      const sourcesById = await loadSourcesFor(policyRelease.regulations);
      const data = {
        policyVersion: releaseId,
        policyCommitSha: policyRelease.policyCommitSha,
        reviewedOn,
        ...toAssessmentMedication(toMedicationView(medicationVersion)),
      };
      const rules = regulationOrder(policyRelease.regulations).map(
        ({ regulationVersion }) => ({
          countryCode: regulationVersion.countryCode,
          rule: toAssessmentRule(
            toRuleView(regulationVersion, sourcesById),
            reviewedOn
          ),
        })
      );
      return {
        medication: {
          medicationId,
          productName: data.productName,
          manufacturer: medicationVersion.manufacturer,
          dosageForm: medicationVersion.dosageForm,
          medicationClass: medicationVersion.medicationClass,
          approvedDosage: medicationVersion.catalogEntry.approvedDosage,
          category: medicationVersion.category,
          imageUrl: medicationVersion.imageUrl,
          strengths: toIngredientStrengths(medicationVersion.ingredientsJson),
        },
        data,
        rules,
      };
    },
    async searchMedications(
      releaseId: string,
      query: string
    ): Promise<MedicationSearchResult[]> {
      const entries = await prisma.releaseMedication.findMany({
        where: {
          policyReleaseId: releaseId,
          medicationVersion: {
            productName: { contains: query.replace(/[\\%_]/g, "\\$&") },
          },
        },
        orderBy: [
          { medicationVersion: { productName: "asc" } },
          { medicationId: "asc" },
        ],
        take: 50,
        select: {
          medicationId: true,
          medicationVersion: {
            select: {
              productName: true,
              manufacturer: true,
              dosageForm: true,
              category: true,
              imageUrl: true,
              ingredientsJson: true,
            },
          },
        },
      });
      return entries.map(({ medicationId, medicationVersion }) => ({
        medicationId,
        productName: medicationVersion.productName,
        manufacturer: medicationVersion.manufacturer,
        dosageForm: medicationVersion.dosageForm,
        category: medicationVersion.category,
        imageUrl: medicationVersion.imageUrl,
        strengths: toIngredientStrengths(medicationVersion.ingredientsJson),
      }));
    },
    async check() {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}

export type MysqlRepository = ReturnType<typeof createMysqlRepository>;
