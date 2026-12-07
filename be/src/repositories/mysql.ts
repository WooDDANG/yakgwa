import { z } from "zod";
import { createAssessmentHistoryRepository } from "./assessment-history.js";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { silentLogger, type Logger } from "../config/logger.js";
import { PrismaClient, type Prisma } from "../generated/prisma/client.js";
import type {
  AssessmentRule,
  AssessmentBatch,
  AssessmentMedicationData,
} from "../entity/assessment.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import type {
  DestinationRegulations,
  NextActions,
} from "../entity/regulation.js";
import { decisionStatuses } from "../entity/decision-status.js";
import {
  countryCodePattern,
  destinationClasses,
  destinationClassFor,
  type DestinationClassesByCountry,
} from "../entity/destination-class.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { MedicationDetailData } from "../entity/medication-detail.js";

// regulation_version.next_actions JSON. 적재기가 검증해 넣지만, 읽을 때도 형식을 확인한 뒤 좁힌다.
const storedNextActions = z
  .partialRecord(z.enum(decisionStatuses), z.string())
  .nullable() satisfies z.ZodType<NextActions>;
// medication_version.destination_classes JSON. 나라 코드 → 목적지 분류.
const storedDestinationClasses = z
  .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
  .nullable() satisfies z.ZodType<DestinationClassesByCountry | null>;

const assessmentIngredients = {
  include: { ingredient: true },
} satisfies Prisma.MedicationVersion$ingredientsArgs;

function releaseRegulations(destination?: string) {
  return {
    where: {
      regulationVersion: { countryCode: destination, direction: "IMPORT" },
    },
    orderBy: { regulationVersionId: "asc" },
    select: {
      regulationVersion: {
        include: {
          targets: true,
          evidence: {
            include: {
              sourceSnapshot: { include: { sourceDocument: true } },
            },
          },
        },
      },
    },
  } as const satisfies Prisma.PolicyRelease$regulationsArgs;
}

type RegulationVersion = Prisma.ReleaseRegulationGetPayload<
  Pick<ReturnType<typeof releaseRegulations>, "select">
>["regulationVersion"];

function toAssessmentRule(
  rule: RegulationVersion,
  reviewedOn: string
): AssessmentRule {
  return {
    id: rule.id,
    type: rule.ruleType,
    parameters: rule.parameters,
    effectiveFrom: rule.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: rule.effectiveTo?.toISOString().slice(0, 10) ?? null,
    targetType: rule.targetType,
    targetMedicationClass: rule.targetMedicationClass,
    targetDestinationClass: rule.targetDestinationClass,
    targetIngredientIds: rule.targets.map(({ ingredientId }) => ingredientId),
    evidence: rule.evidence.map(({ locator, sourceSnapshot }) => ({
      locator,
      url: sourceSnapshot.sourceDocument.url,
      authority: sourceSnapshot.sourceDocument.authority,
      checkedOn: reviewedOn,
    })),
    nextActions: storedNextActions.parse(rule.nextActions),
  };
}

function toAssessmentMedication(
  medication: Prisma.MedicationVersionGetPayload<{
    include: { ingredients: typeof assessmentIngredients };
  }>,
  destination?: string
): AssessmentMedicationData {
  const destinationClasses = storedDestinationClasses.parse(
    medication.destinationClasses
  );
  return {
    medicationDataVersion: medication.id,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    maxDaily:
      medication.maxDailyQuantity && medication.maxDailyUnit
        ? {
            quantity: medication.maxDailyQuantity.toString(),
            unit: medication.maxDailyUnit,
          }
        : null,
    destinationClasses,
    destinationClass: destinationClassFor(destinationClasses, destination),
    ingredients: medication.ingredients.map((item) => ({
      ingredientId: item.ingredientId,
      whoInn: item.ingredient.whoInn,
      amount: item.amount?.toString() ?? null,
      amountUnit: item.amountUnit,
      basisQuantity: item.basisQuantity.toString(),
      basisUnit: item.basisUnit,
      percentage: item.percentage?.toString() ?? null,
    })),
  };
}

export function createMysqlRepository(
  databaseUrl: string,
  logger: Logger = silentLogger
) {
  const adapter = new PrismaMariaDb(databaseUrl);
  const prisma = new PrismaClient({
    adapter,
    log: [
      { level: "query", emit: "event" },
      { level: "warn", emit: "event" },
    ],
  });
  // 파라미터(세션 ID·판정 입력 등)는 남기지 않고, 자리표시자가 든 SQL과 소요 시간만 debug로 남긴다.
  prisma.$on("query", ({ query, duration }) => {
    logger.debug({ sql: query, durationMs: duration }, "DB 쿼리 실행");
  });
  prisma.$on("warn", ({ message }) => {
    logger.warn({ prisma: message }, "DB 클라이언트 경고");
  });

  return {
    history: createAssessmentHistoryRepository(prisma),
    async findActiveRelease(
      environment: string
    ): Promise<ActivePolicyRelease | null> {
      const service = await prisma.serviceEnvironment.findUnique({
        where: { id: environment },
        select: {
          activeRelease: { select: { id: true, policyCommitSha: true } },
        },
      });
      return service?.activeRelease ?? null;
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
        reviewedOn: release.reviewedOn.toISOString().slice(0, 10),
        regulations: release.regulations.map(({ regulationVersion }) => ({
          countryCode: regulationVersion.countryCode,
          effectiveFrom: regulationVersion.effectiveFrom
            .toISOString()
            .slice(0, 10),
          effectiveTo:
            regulationVersion.effectiveTo?.toISOString().slice(0, 10) ?? null,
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
          regulations: releaseRegulations(destination),
          medications: {
            where: { medicationId: { in: [...medicationIds] } },
            select: {
              medicationId: true,
              medicationVersion: {
                include: { ingredients: assessmentIngredients },
              },
            },
          },
        },
      });
      if (!release) return null;
      const reviewedOn = release.reviewedOn.toISOString().slice(0, 10);
      return {
        policy: {
          policyVersion: releaseId,
          policyCommitSha: release.policyCommitSha,
          reviewedOn,
          rules: release.medications.length
            ? release.regulations.map(({ regulationVersion }) =>
                toAssessmentRule(regulationVersion, reviewedOn)
              )
            : [],
        },
        medications: new Map(
          release.medications.map(({ medicationId, medicationVersion }) => [
            medicationId.toLowerCase(),
            toAssessmentMedication(medicationVersion, destination),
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
              ingredients: assessmentIngredients,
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
      const reviewedOn = policyRelease.reviewedOn.toISOString().slice(0, 10);
      const data = {
        policyVersion: releaseId,
        policyCommitSha: policyRelease.policyCommitSha,
        reviewedOn,
        ...toAssessmentMedication(medicationVersion),
      };
      const rules = policyRelease.regulations.map(({ regulationVersion }) => ({
        countryCode: regulationVersion.countryCode,
        rule: toAssessmentRule(regulationVersion, reviewedOn),
      }));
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
          strengths: data.ingredients.map(
            ({ whoInn, amount, amountUnit, basisQuantity, basisUnit }) => ({
              whoInn,
              amount,
              amountUnit,
              basisQuantity,
              basisUnit,
            })
          ),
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
              ingredients: {
                orderBy: [{ ingredientId: "asc" }, { id: "asc" }],
                select: {
                  ingredient: { select: { whoInn: true } },
                  amount: true,
                  amountUnit: true,
                  basisQuantity: true,
                  basisUnit: true,
                },
              },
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
        strengths: medicationVersion.ingredients.map(
          ({ ingredient, ...strength }) => ({
            whoInn: ingredient.whoInn,
            amount: strength.amount?.toString() ?? null,
            amountUnit: strength.amountUnit,
            basisQuantity: strength.basisQuantity.toString(),
            basisUnit: strength.basisUnit,
          })
        ),
      }));
    },
    async check() {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}

export type MysqlRepository = ReturnType<typeof createMysqlRepository>;
