import { createHash } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { Prisma } from "../../generated/prisma/client.js";
import {
  parsePolicyFiles,
  type PolicyMedication,
  type PolicyRegulation,
  type PolicySource,
} from "./policy-files.js";

type Transaction = Prisma.TransactionClient;

/** 키 순서와 무관하게 같은 내용이면 같은 문자열이 되도록 직렬화한다. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const contentSha256 = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");

async function loadSources(db: Transaction, sources: PolicySource[]) {
  const snapshots = new Map<string, string>();
  for (const source of sources) {
    const existing = await db.sourceDocument.findUnique({
      where: { id: source.id },
    });
    if (
      existing &&
      (existing.authority !== source.authority || existing.url !== source.url)
    ) {
      throw new Error(
        `sources/${source.id}.json: 같은 출처 ID에 다른 기관·URL이 이미 적재돼 있음`
      );
    }
    if (!existing) {
      await db.sourceDocument.create({
        data: { id: source.id, authority: source.authority, url: source.url },
      });
    }
    const where = {
      sourceDocumentId: source.id,
      sourceSha256: source.snapshot.sha256,
    };
    const snapshot =
      (await db.sourceSnapshot.findFirst({ where })) ??
      (await db.sourceSnapshot.create({
        data: {
          ...where,
          capturedAt: new Date(source.snapshot.capturedAt),
          sourceLocation: source.snapshot.location,
        },
      }));
    snapshots.set(source.id, snapshot.id);
  }
  return snapshots;
}

async function loadIngredients(db: Transaction, whoInns: Iterable<string>) {
  const ids = new Map<string, string>();
  for (const whoInn of new Set(whoInns)) {
    const ingredient = await db.ingredient.upsert({
      where: { whoInn },
      create: { id: whoInn, whoInn },
      update: {},
    });
    ids.set(whoInn, ingredient.id);
  }
  return ids;
}

async function loadMedication(
  db: Transaction,
  medication: PolicyMedication,
  ingredientIds: Map<string, string>
) {
  const { itemCode, catalogSha256, maxDaily, ingredients, ...product } =
    medication;
  const entry = await db.catalogEntry.findFirst({
    where: { itemCode, catalogImport: { sourceSha256: catalogSha256 } },
    select: { id: true, medicationId: true },
  });
  if (!entry) {
    throw new Error(
      `medications/${itemCode}.json: 카탈로그 원본(${catalogSha256})에서 품목기준코드 ${itemCode}를 찾지 못함`
    );
  }
  const hash = contentSha256(medication);
  const existing = await db.medicationVersion.findFirst({
    where: { medicationId: entry.medicationId, contentSha256: hash },
    select: { id: true },
  });
  const version =
    existing ??
    (await db.medicationVersion.create({
      data: {
        medicationId: entry.medicationId,
        catalogEntryId: entry.id,
        contentSha256: hash,
        productName: product.productName,
        manufacturer: product.manufacturer ?? null,
        dosageForm: product.dosageForm ?? null,
        category: product.category ?? null,
        imageUrl: product.imageUrl ?? null,
        medicationClass: product.medicationClass,
        maxDailyQuantity: maxDaily?.quantity ?? null,
        maxDailyUnit: maxDaily?.unit ?? null,
        ingredients: {
          create: ingredients.map((ingredient) => ({
            ingredientId: ingredientIds.get(ingredient.whoInn)!,
            amount: ingredient.amount,
            amountUnit: ingredient.amountUnit,
            basisQuantity: ingredient.basisQuantity,
            basisUnit: ingredient.basisUnit,
            percentage: ingredient.percentage ?? null,
          })),
        },
      },
      select: { id: true },
    }));
  return { medicationId: entry.medicationId, medicationVersionId: version.id };
}

async function loadRegulation(
  db: Transaction,
  regulation: PolicyRegulation,
  sources: PolicySource[],
  snapshotIds: Map<string, string>,
  ingredientIds: Map<string, string>
) {
  // 근거가 가리키는 원문 스냅샷이 바뀌어도 새 규정 버전이 되도록 출처 내용까지 해시한다.
  const hash = contentSha256({
    ...regulation,
    evidence: regulation.evidence.map((evidence) => ({
      ...evidence,
      source: sources.find(({ id }) => id === evidence.sourceId),
    })),
  });
  await db.countryRegulation.upsert({
    where: { id: regulation.id },
    create: { id: regulation.id },
    update: {},
  });
  const existing = await db.regulationVersion.findFirst({
    where: { regulationId: regulation.id, contentSha256: hash },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await db.regulationVersion.create({
    data: {
      regulationId: regulation.id,
      contentSha256: hash,
      countryCode: regulation.countryCode,
      direction: regulation.direction,
      effectiveFrom: new Date(regulation.effectiveFrom),
      effectiveTo: regulation.effectiveTo
        ? new Date(regulation.effectiveTo)
        : null,
      targetType: regulation.targetType,
      targetMedicationClass: regulation.targetMedicationClass,
      ingredientGroupName: regulation.ingredientGroupName,
      ruleType: regulation.ruleType,
      parameters: regulation.parameters as Prisma.InputJsonObject,
      targets: {
        create: regulation.targetIngredients.map((whoInn) => ({
          ingredientId: ingredientIds.get(whoInn)!,
        })),
      },
      evidence: {
        create: regulation.evidence.map(({ sourceId, locator }) => ({
          sourceSnapshotId: snapshotIds.get(sourceId)!,
          locator,
        })),
      },
    },
    select: { id: true },
  });
  return created.id;
}

async function activate(
  db: Transaction,
  environment: string,
  releaseId: string
) {
  const current = await db.serviceEnvironment.findUnique({
    where: { id: environment },
  });
  if (!current) {
    await db.serviceEnvironment.create({
      data: {
        id: environment,
        activeReleaseId: releaseId,
        activationGeneration: 1,
      },
    });
  } else if (current.activeReleaseId !== releaseId) {
    await db.serviceEnvironment.update({
      where: { id: environment },
      data: {
        activeReleaseId: releaseId,
        activationGeneration: { increment: 1 },
      },
    });
  }
}

/**
 * 한 커밋의 정책 원본을 `INITIAL_SEED` 정책 버전으로 적재하고 서비스 환경에서 활성화한다.
 * 모든 쓰기와 활성 전환은 한 트랜잭션이라, 실패하면 기존 활성 버전이 그대로 남는다.
 * 같은 커밋을 다시 적재하면 기존 정책 버전을 돌려준다(ADR-0006).
 */
export async function loadPolicyRelease(
  prisma: PrismaClient,
  {
    commitSha,
    files,
    environment,
  }: {
    commitSha: string;
    files: ReadonlyMap<string, string>;
    environment: string;
  }
) {
  const policy = parsePolicyFiles(files);
  return prisma.$transaction(
    async (db) => {
      const existing = await db.policyRelease.findUnique({
        where: { policyCommitSha: commitSha },
      });
      if (existing) {
        await activate(db, environment, existing.id);
        return existing;
      }
      const snapshotIds = await loadSources(db, policy.sources);
      const ingredientIds = await loadIngredients(db, [
        ...policy.medications.flatMap(({ ingredients }) =>
          ingredients.map(({ whoInn }) => whoInn)
        ),
        ...policy.regulations.flatMap(
          ({ targetIngredients }) => targetIngredients
        ),
      ]);
      const medications = [];
      for (const medication of policy.medications) {
        medications.push(await loadMedication(db, medication, ingredientIds));
      }
      const regulationVersionIds = [];
      for (const regulation of policy.regulations) {
        regulationVersionIds.push(
          await loadRegulation(
            db,
            regulation,
            policy.sources,
            snapshotIds,
            ingredientIds
          )
        );
      }
      const release = await db.policyRelease.create({
        data: {
          policyCommitSha: commitSha,
          reviewedOn: new Date(policy.reviewedOn),
          creationPath: "INITIAL_SEED",
          medications: { create: medications },
          regulations: {
            create: regulationVersionIds.map((regulationVersionId) => ({
              regulationVersionId,
            })),
          },
        },
      });
      await activate(db, environment, release.id);
      return release;
    },
    { timeout: 120_000 }
  );
}
