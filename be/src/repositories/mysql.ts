import { createAccountRepository } from "./account.js";
import { createAssessmentHistoryRepository } from "./assessment-history.js";
import {
  createCurrentPolicyRepository,
  readCurrentPolicy,
} from "./current-policy.js";
import { createDebugRepository } from "./debug.js";
import { createPolicyOperationsRepository } from "./policy-operations.js";
import { createMaintenanceSnapshotRepository } from "./maintenance-snapshot.js";
import { createMaintenanceRunViewRepository } from "./maintenance-run-view.js";
import { createJudgementSessionRepository } from "./judgement-session.js";
import { silentLogger, type Logger } from "../config/logger.js";
import { createPrisma } from "./prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import type { AssessmentBatch } from "../entity/assessment.js";
import { currentAssessmentBatch } from "../entity/current-policy.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { MedicationDetailData } from "../entity/medication-detail.js";
import { toIngredientStrengths } from "./mysql-mappers.js";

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

  const currentPolicy = createCurrentPolicyRepository(prisma);
  const hasCurrentPolicy = async () =>
    (await prisma.currentPolicyState.findUnique({ where: { id: 1 } })) !== null;

  return {
    currentPolicy,
    history: createAssessmentHistoryRepository(prisma),
    accounts: createAccountRepository(prisma),
    debug: createDebugRepository(prisma),
    judgementSessions: createJudgementSessionRepository(prisma),
    operations: createPolicyOperationsRepository(prisma),
    maintenanceRunViews: createMaintenanceRunViewRepository(prisma),
    snapshots: createMaintenanceSnapshotRepository(prisma),
    async findLatestRelease(): Promise<ActivePolicyRelease | null> {
      return prisma.policyRelease.findFirst({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, policyCommitSha: true },
      });
    },
    async findCurrentStateHash(): Promise<string | null> {
      return (await currentPolicy.load())?.stateHash ?? null;
    },
    async loadDestinations(): Promise<string[] | null> {
      if (!(await hasCurrentPolicy())) return null;
      const rows = await prisma.currentRegulation.findMany({
        where: { direction: "IMPORT" },
        select: { countryCode: true },
        distinct: ["countryCode"],
        orderBy: { countryCode: "asc" },
      });
      return rows.map(({ countryCode }) => countryCode);
    },
    async loadAssessments(
      destination: string
    ): Promise<AssessmentBatch | null> {
      const snapshot = await currentPolicy.load();
      return snapshot && currentAssessmentBatch(snapshot, destination);
    },
    loadMedicationDetail(
      medicationId: string
    ): Promise<MedicationDetailData | "medication_not_found" | null> {
      // 규정과 품목 정보를 한 시점의 스냅샷으로 읽는다.
      return prisma.$transaction(
        async (db) => {
          const snapshot = await readCurrentPolicy(db);
          if (!snapshot) return null;
          const row = await db.currentMedication.findUnique({
            where: { medicationId },
            include: {
              medicationVersion: {
                include: { catalogEntry: { select: { approvedDosage: true } } },
              },
            },
          });
          if (!row) return "medication_not_found" as const;
          const { medicationVersion } = row;
          // 목적지 없이 만든 판정 입력. 목적지 분류는 상세가 나라마다 정한다.
          const { policy, medications } = currentAssessmentBatch(snapshot, "");
          const data = medications.get(medicationId.toLowerCase())!;
          const countries = new Set(
            snapshot.regulations.map(({ countryCode }) => countryCode)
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
              strengths: toIngredientStrengths(
                medicationVersion.ingredientsJson
              ),
            },
            data: { ...policy, ...data },
            rules: [...countries].flatMap((countryCode) =>
              currentAssessmentBatch(snapshot, countryCode).policy.rules.map(
                (rule) => ({ countryCode, rule })
              )
            ),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      );
    },
    async searchMedications(
      query: string
    ): Promise<MedicationSearchResult[] | null> {
      if (!(await hasCurrentPolicy())) return null;
      const entries = await prisma.currentMedication.findMany({
        where: {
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
