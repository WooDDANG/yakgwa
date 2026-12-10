import { createAssessmentHistoryRepository } from "./assessment-history.js";
import { createCurrentPolicyRepository } from "./current-policy.js";
import { createDebugRepository } from "./debug.js";
import { createPolicyOperationsRepository } from "./policy-operations.js";
import { createMaintenanceRunViewRepository } from "./maintenance-run-view.js";
import { createJudgementSessionRepository } from "./judgement-session.js";
import { silentLogger, type Logger } from "../config/logger.js";
import { createPrisma } from "./prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import {
  toAssessmentMedication,
  toAssessmentRule,
} from "../entity/assessment-input.js";
import type { CountryCoverage } from "../entity/coverage.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import type { DestinationRegulations } from "../entity/regulation.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { MedicationDetailData } from "../entity/medication-detail.js";
import {
  regulationOrder,
  releaseRegulations,
  storedClassifications,
  storedCoverage,
  storedEvidence,
  toIngredientStrengths,
  toMedicationView,
  toRuleView,
  toUtcDate,
  type RegulationVersion,
  type SourceMeta,
} from "./mysql-mappers.js";

async function loadSourcesFor(
  db: Prisma.TransactionClient,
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
  const docs = await db.sourceDocument.findMany({
    where: { id: { in: sourceIds } },
    select: { id: true, url: true, authority: true },
  });
  return new Map(docs.map((doc) => [doc.id, doc]));
}

/** 릴리스 경로의 판정 입력. 이행 검증(#497)이 같은 트랜잭션에서 새 경로와 비교한다. */
export async function readReleaseAssessments(
  db: Prisma.TransactionClient,
  releaseId: string,
  medicationIds: readonly string[],
  destination: string
): Promise<AssessmentBatch | null> {
  const release = await db.policyRelease.findUnique({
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
    ? await loadSourcesFor(db, release.regulations)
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
        ? regulationOrder(release.regulations).map(({ regulationVersion }) =>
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

  return {
    currentPolicy: createCurrentPolicyRepository(prisma),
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
    loadAssessments: (
      releaseId: string,
      medicationIds: readonly string[],
      destination: string
    ) => readReleaseAssessments(prisma, releaseId, medicationIds, destination),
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
      const sourcesById = await loadSourcesFor(
        prisma,
        policyRelease.regulations
      );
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
