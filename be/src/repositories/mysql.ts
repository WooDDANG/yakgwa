import { z } from "zod";
import { createAssessmentHistoryRepository } from "./assessment-history.js";
import { createPolicyOperationsRepository } from "./policy-operations.js";
import { createMaintenanceRunViewRepository } from "./maintenance-run-view.js";
import { createJudgementSessionRepository } from "./judgement-session.js";
import { silentLogger, type Logger } from "../config/logger.js";
import type { Prisma } from "../generated/prisma/client.js";
import { createPrisma } from "./prisma.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import {
  toAssessmentMedication,
  toAssessmentRule,
  type MedicationView,
  type RuleView,
} from "../entity/assessment-input.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import {
  inRegulationOrder,
  type DestinationRegulations,
  type NextActions,
} from "../entity/regulation.js";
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
// medication_version.destination_classes JSON. 나라 코드 → 목적지 분류.
const storedDestinationClasses = z
  .record(z.string().regex(countryCodePattern), z.enum(destinationClasses))
  .nullable() satisfies z.ZodType<DestinationClassesByCountry | null>;

const assessmentIngredients = {
  include: { ingredient: true },
} satisfies Prisma.MedicationVersion$ingredientsArgs;

// 성분 함량을 만드는 데 필요한 열. 검색처럼 필요한 열만 고르는 조회가 쓴다.
const ingredientStrength = {
  ingredient: { select: { whoInn: true } },
  amount: true,
  amountUnit: true,
  basisQuantity: true,
  basisUnit: true,
} satisfies Prisma.MedicationIngredientSelect;

/** DB의 날짜 값을 판정에 쓰는 UTC 날짜 문자열(`YYYY-MM-DD`)로 바꾼다. */
function toUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * 성분 함량 행의 `Decimal`을 정밀도를 유지하는 문자열로 바꾼다.
 * 함량을 확인하지 못한 성분은 `amount`가 `null`이다.
 */
function toIngredientStrength({
  ingredient,
  amount,
  amountUnit,
  basisQuantity,
  basisUnit,
}: Prisma.MedicationIngredientGetPayload<{
  select: typeof ingredientStrength;
}>): MedicationSearchResult["strengths"][number] {
  return {
    whoInn: ingredient.whoInn,
    amount: amount?.toString() ?? null,
    amountUnit,
    basisQuantity: basisQuantity.toString(),
    basisUnit,
  };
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
function toRuleView(rule: RegulationVersion): RuleView {
  return {
    id: rule.id,
    ruleType: rule.ruleType,
    parameters: rule.parameters,
    effectiveFrom: toUtcDate(rule.effectiveFrom),
    effectiveTo: rule.effectiveTo ? toUtcDate(rule.effectiveTo) : null,
    targetType: rule.targetType,
    targetMedicationClass: rule.targetMedicationClass,
    targetDestinationClass: rule.targetDestinationClass,
    targetIngredientIds: rule.targets.map(({ ingredientId }) => ingredientId),
    evidence: rule.evidence.map(({ locator, sourceSnapshot }) => ({
      sourceId: sourceSnapshot.sourceDocument.id,
      locator,
      url: sourceSnapshot.sourceDocument.url,
      authority: sourceSnapshot.sourceDocument.authority,
    })),
    nextActions: storedNextActions.parse(rule.nextActions),
  };
}

/** 품목 버전 행에서 판정 입력 매핑이 받는 품목 view를 만든다. */
function toMedicationView(
  medication: Prisma.MedicationVersionGetPayload<{
    include: { ingredients: typeof assessmentIngredients };
  }>
): MedicationView {
  return {
    medicationDataVersion: medication.id,
    productName: medication.productName,
    imageUrl: medication.imageUrl,
    medicationClass: medication.medicationClass,
    maxDaily:
      medication.maxDailyQuantity && medication.maxDailyUnit
        ? {
            quantity: medication.maxDailyQuantity,
            unit: medication.maxDailyUnit,
          }
        : null,
    destinationClasses: storedDestinationClasses.parse(
      medication.destinationClasses
    ),
    ingredients: medication.ingredients.map((item) => ({
      ingredientId: item.ingredientId,
      whoInn: item.ingredient.whoInn,
      amount: item.amount,
      amountUnit: item.amountUnit,
      basisQuantity: item.basisQuantity,
      basisUnit: item.basisUnit,
      percentage: item.percentage,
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

  return {
    history: createAssessmentHistoryRepository(prisma),
    judgementSessions: createJudgementSessionRepository(prisma),
    operations: createPolicyOperationsRepository(prisma),
    maintenanceRunViews: createMaintenanceRunViewRepository(prisma),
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
          regulations: releaseRegulations(destination),
          coverage: {
            where: { countryCode: destination },
            select: { area: true, status: true },
          },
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
      const reviewedOn = toUtcDate(release.reviewedOn);
      return {
        policy: {
          policyVersion: releaseId,
          policyCommitSha: release.policyCommitSha,
          reviewedOn,
          coverage: Object.fromEntries(
            release.coverage.map(({ area, status }) => [area, status])
          ),
          rules: release.medications.length
            ? regulationOrder(release.regulations).map(
                ({ regulationVersion }) =>
                  toAssessmentRule(toRuleView(regulationVersion), reviewedOn)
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
      const reviewedOn = toUtcDate(policyRelease.reviewedOn);
      const data = {
        policyVersion: releaseId,
        policyCommitSha: policyRelease.policyCommitSha,
        reviewedOn,
        ...toAssessmentMedication(toMedicationView(medicationVersion)),
      };
      const rules = regulationOrder(policyRelease.regulations).map(
        ({ regulationVersion }) => ({
          countryCode: regulationVersion.countryCode,
          rule: toAssessmentRule(toRuleView(regulationVersion), reviewedOn),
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
          strengths: medicationVersion.ingredients.map(toIngredientStrength),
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
                select: ingredientStrength,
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
        strengths: medicationVersion.ingredients.map(toIngredientStrength),
      }));
    },
    async check() {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}

export type MysqlRepository = ReturnType<typeof createMysqlRepository>;
