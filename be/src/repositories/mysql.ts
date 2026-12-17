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
import {
  catalogStrengths,
  type CatalogUnitFields,
} from "../entity/catalog-ingredient.js";
import { currentAssessmentBatch } from "../entity/current-policy.js";
import type { ActivePolicyRelease } from "../entity/policy-release.js";
import type { MedicationSearchResult } from "../entity/medication-search.js";
import type { MedicationDetailData } from "../entity/medication-detail.js";
import { toIngredientStrengths } from "./mysql-mappers.js";
import type { CatalogBatch } from "../services/policy-catalog.js";
import { z } from "zod";

/** 검색 결과 상한. 현재 정책 품목을 먼저 채우고 남는 자리를 카탈로그로 채운다. */
const searchLimit = 50;

/** 카탈로그 품목을 검색·판정에 쓸 조건: 허가 상태가 정상이고 식약처 정규화 적재본(의약품 구분이 있는 행)이다. */
const screenedCatalogEntry = {
  permitStatus: "정상",
  medicationClass: { not: null },
} as const;

const linkedIngredients = z.object({
  ingredients: z.record(z.string(), z.unknown()),
});

/** 카탈로그 행의 단위 총량과 제형 분류. 검색 결과의 수량 단위와 판정 입력의 함량 기준이 같은 값을 읽는다. */
function catalogUnitFields(entry: {
  dosageFormClass: string | null;
  unitTotalAmount: Prisma.Decimal | null;
  unitTotalUnit: string | null;
  unitTotalMethod: string | null;
}): CatalogUnitFields {
  return {
    dosageFormClass: entry.dosageFormClass,
    unitTotal:
      entry.unitTotalAmount && entry.unitTotalUnit
        ? {
            amount: entry.unitTotalAmount.toFixed(),
            unit: entry.unitTotalUnit,
            method: entry.unitTotalMethod,
          }
        : null,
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
    async loadCatalogMedications(
      destination: string,
      medicationIds: string[]
    ): Promise<CatalogBatch | null> {
      if (!(await hasCurrentPolicy())) return null;
      const [country, entries] = await Promise.all([
        prisma.currentCountryPolicy.findUnique({
          where: { countryCode: destination },
          select: { ingredientLinkJson: true },
        }),
        prisma.catalogEntry.findMany({
          where: {
            medicationId: { in: medicationIds },
            ...screenedCatalogEntry,
          },
          select: {
            id: true,
            medicationId: true,
            productName: true,
            narcoticKind: true,
            medicationClass: true,
            dosageForm: true,
            dosageFormClass: true,
            unitTotalAmount: true,
            unitTotalUnit: true,
            unitTotalMethod: true,
            maxDailyUnits: true,
            ingredients: {
              select: {
                materialCode: true,
                nameEnMethod: true,
                nameEn: true,
                baseNameEn: true,
                saltSuffixEn: true,
                amountValue: true,
                unit: true,
              },
            },
          },
        }),
      ]);
      // 성분 연결표가 없으면 일본 목록 대조를 못 하므로 "문제 없음"을 낼 수 없다. 현재 정책을 쓸 수 없는 것으로 본다.
      const links = linkedIngredients.safeParse(country?.ingredientLinkJson);
      if (!links.success) return null;
      return {
        medications: entries.map((entry) => ({
          medicationId: entry.medicationId,
          entryId: entry.id,
          productName: entry.productName,
          narcoticKind: entry.narcoticKind,
          // screenedCatalogEntry가 의약품 구분이 있는 행만 읽는다.
          medicationClass: entry.medicationClass!,
          dosageForm: entry.dosageForm,
          ...catalogUnitFields(entry),
          maxDailyUnits: entry.maxDailyUnits?.toFixed() ?? null,
          ingredients: entry.ingredients.map(({ amountValue, ...rest }) => ({
            ...rest,
            amount: amountValue?.toFixed() ?? null,
          })),
        })),
        linkedMaterialCodes: new Set(Object.keys(links.data.ingredients)),
      };
    },
    async searchMedications(
      query: string
    ): Promise<MedicationSearchResult[] | null> {
      if (!(await hasCurrentPolicy())) return null;
      const contains = query.replace(/[\\%_]/g, "\\$&");
      const entries = await prisma.currentMedication.findMany({
        where: { medicationVersion: { productName: { contains } } },
        orderBy: [
          { medicationVersion: { productName: "asc" } },
          { medicationId: "asc" },
        ],
        take: searchLimit,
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
      const found: MedicationSearchResult[] = entries.map(
        ({ medicationId, medicationVersion }) => ({
          medicationId,
          productName: medicationVersion.productName,
          manufacturer: medicationVersion.manufacturer,
          dosageForm: medicationVersion.dosageForm,
          category: medicationVersion.category,
          imageUrl: medicationVersion.imageUrl,
          strengths: toIngredientStrengths(medicationVersion.ingredientsJson),
        })
      );
      if (found.length >= searchLimit) return found;
      // 현재 정책에 없는 품목도 카탈로그 전체에서 찾는다.
      // 허가 상태가 정상이고 식약처 정규화 적재본에 있는 품목만 찾는다(판정이 같은 조건으로 성분을 읽는다).
      // 성분 함량을 함께 실어 화면이 반입 수량의 단위를 알게 한다. 단위가 없으면 화면이 수량을 보내지 못한다.
      // shortcut: 제품명 부분 일치만 쓴다(인덱스 없이 전체 훑기). 느려지면 FULLTEXT 인덱스로 바꾼다.
      const seen = new Set(found.map(({ medicationId }) => medicationId));
      const catalog = await prisma.catalogEntry.findMany({
        where: { productName: { contains }, ...screenedCatalogEntry },
        orderBy: [{ productName: "asc" }, { medicationId: "asc" }],
        take: searchLimit * 2,
        select: {
          medicationId: true,
          productName: true,
          manufacturer: true,
          dosageForm: true,
          dosageFormClass: true,
          unitTotalAmount: true,
          unitTotalUnit: true,
          unitTotalMethod: true,
          ingredients: {
            select: {
              nameKr: true,
              nameEn: true,
              baseNameEn: true,
              amountValue: true,
              unit: true,
            },
            orderBy: [{ materialCode: "asc" }, { totalAmountSequence: "asc" }],
          },
        },
      });
      for (const entry of catalog) {
        if (found.length >= searchLimit) break;
        if (seen.has(entry.medicationId)) continue;
        seen.add(entry.medicationId);
        found.push({
          medicationId: entry.medicationId,
          productName: entry.productName,
          manufacturer: entry.manufacturer,
          dosageForm: entry.dosageForm,
          category: null,
          imageUrl: null,
          strengths: catalogStrengths(
            catalogUnitFields(entry),
            entry.ingredients.map(({ amountValue, ...rest }) => ({
              ...rest,
              amount: amountValue?.toFixed() ?? null,
            }))
          ),
        });
      }
      return found;
    },
    async check() {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}

export type MysqlRepository = ReturnType<typeof createMysqlRepository>;
