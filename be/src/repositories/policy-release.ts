import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { regulatoryAreas } from "../entity/coverage.js";
import type {
  PolicyMedication,
  PolicyRegulation,
  PolicySource,
  StorePolicyRelease,
} from "../entity/policy-source.js";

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

/**
 * 원문 근거를 적재한다. 출처 문서는 ID 하나에 한 행이라 기관·URL을 Git의 값으로 갱신하고,
 * 스냅샷은 해시·위치·확인 시각이 모두 같을 때만 기존 행을 다시 쓴다.
 */
async function loadSources(db: Transaction, sources: PolicySource[]) {
  const snapshots = new Map<string, string>();
  for (const { id, authority, url, snapshot } of sources) {
    await db.sourceDocument.upsert({
      where: { id },
      create: { id, authority, url },
      update: { authority, url },
    });
    // 참조 출처는 출처 문서만 남긴다. 규정의 근거가 될 수 없어 스냅샷이 없다(ADR-0011).
    if (!snapshot) continue;
    const data = {
      sourceDocumentId: id,
      sourceSha256: snapshot.sha256,
      sourceLocation: snapshot.location,
      capturedAt: new Date(snapshot.capturedAt),
    };
    const row =
      (await db.sourceSnapshot.findFirst({ where: data })) ??
      (await db.sourceSnapshot.create({ data }));
    snapshots.set(id, row.id);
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

/**
 * 같은 적재에서 만든 조회 표에서 ID를 찾는다. 정책 원본의 참조는 파싱할 때 검증하므로,
 * 찾지 못하면 적재 코드의 불변식이 깨진 것이다.
 */
function lookupId(ids: Map<string, string>, key: string): string {
  const id = ids.get(key);
  if (id === undefined)
    throw new Error(`적재 중 조회 표에서 ${key}를 찾지 못함`);
  return id;
}

/** 한 번의 적재에서 만든 조회 표. 품목·규정 적재가 함께 쓴다. */
type LoadContext = {
  ingredientIds: Map<string, string>;
  snapshotIds: Map<string, string>;
  sourcesById: Map<string, PolicySource>;
};

/**
 * 정책 원본 품목을 품목 버전 쓰기 값으로 바꾼다. 원본에서 생략한 선택 값은 DB의 `null`로 저장한다.
 * 파싱 단계에서 `null`로 바꾸면 내용 해시(`contentSha256`)가 달라져 기존 품목 버전을 다시 쓰지 못하므로,
 * 원본 값은 그대로 두고 저장할 때만 바꾼다.
 */
function toMedicationVersionData(
  {
    productName,
    manufacturer,
    dosageForm,
    category,
    imageUrl,
    medicationClass,
    maxDaily,
    destinationClasses,
    ingredients,
  }: PolicyMedication,
  ingredientIds: LoadContext["ingredientIds"]
) {
  return {
    productName,
    manufacturer: manufacturer ?? null,
    dosageForm: dosageForm ?? null,
    category: category ?? null,
    imageUrl: imageUrl ?? null,
    medicationClass,
    maxDailyQuantity: maxDaily?.quantity ?? null,
    maxDailyUnit: maxDaily?.unit ?? null,
    destinationClasses: destinationClasses ?? Prisma.DbNull,
    ingredients: {
      create: ingredients.map((ingredient) => ({
        ingredientId: lookupId(ingredientIds, ingredient.whoInn),
        amount: ingredient.amount,
        amountUnit: ingredient.amountUnit,
        basisQuantity: ingredient.basisQuantity,
        basisUnit: ingredient.basisUnit,
        percentage: ingredient.percentage ?? null,
      })),
    },
  } satisfies Omit<
    Prisma.MedicationVersionUncheckedCreateInput,
    "medicationId" | "catalogEntryId" | "contentSha256"
  >;
}

async function loadMedication(
  db: Transaction,
  medication: PolicyMedication,
  { ingredientIds }: LoadContext
) {
  const { itemCode, catalogSha256 } = medication;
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
        ...toMedicationVersionData(medication, ingredientIds),
      },
      select: { id: true },
    }));
  return { medicationId: entry.medicationId, medicationVersionId: version.id };
}

/**
 * 규정 버전 해시에 넣는 근거 출처의 내용. 관할·형식·언어(ADR-0011)를 더해도 같은 규정이 새 버전이
 * 되지 않도록 #324 전과 같은 필드만 넣는다.
 */
function hashedSource(source: PolicySource | undefined) {
  if (!source) return undefined;
  const { id, authority, url, snapshot } = source;
  return { id, authority, url, snapshot };
}

async function loadRegulation(
  db: Transaction,
  regulation: PolicyRegulation,
  { ingredientIds, snapshotIds, sourcesById }: LoadContext
) {
  // 근거가 가리키는 원문 스냅샷이 바뀌어도 새 규정 버전이 되도록 출처 내용까지 해시한다.
  const hash = contentSha256({
    ...regulation,
    evidence: regulation.evidence.map((evidence) => ({
      ...evidence,
      source: hashedSource(sourcesById.get(evidence.sourceId)),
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
      targetDestinationClass: regulation.targetDestinationClass,
      ingredientGroupName: regulation.ingredientGroupName,
      ruleType: regulation.ruleType,
      parameters: regulation.parameters as Prisma.InputJsonObject,
      nextActions: regulation.nextActions ?? Prisma.DbNull,
      targets: {
        create: regulation.targetIngredients.map((whoInn) => ({
          ingredientId: lookupId(ingredientIds, whoInn),
        })),
      },
      evidence: {
        create: regulation.evidence.map(({ sourceId, locator }) => ({
          sourceSnapshotId: lookupId(snapshotIds, sourceId),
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

const activeRelease = {
  id: true,
  policyCommitSha: true,
} as const satisfies Prisma.PolicyReleaseSelect;

/**
 * 한 커밋의 정책 원본을 정책 버전으로 적재한다.
 *
 * - 서비스 환경을 주면 `INITIAL_SEED` 정책 버전으로 적재하고 그 환경에서 활성화한다.
 * - 수정안 버전을 주면 그 수정안을 원본으로 기록한 `CHANGE_PROPOSAL` 정책 버전을 준비만 한다.
 *   활성 전환은 반영 작업이 이전 정책 버전과 세대를 확인하며 한다(ADR-0005, `policy-operations.ts`).
 *
 * 모든 쓰기와 활성 전환은 한 트랜잭션이라, 실패하면 기존 활성 버전이 그대로 남는다.
 * 같은 커밋을 다시 적재하면 기존 정책 버전을 돌려준다(ADR-0006). 서비스 환경을 주면 그 정책 버전을
 * 다시 활성화하므로 이전 커밋을 다시 적재하는 것이 롤백이다.
 */
export function createPolicyReleaseStore(
  prisma: PrismaClient
): StorePolicyRelease {
  return ({ commitSha, policy, environment, changeProposalVersionId }) =>
    prisma.$transaction(
      async (db) => {
        const existing = await db.policyRelease.findUnique({
          where: { policyCommitSha: commitSha },
          select: activeRelease,
        });
        if (existing) {
          if (environment !== undefined)
            await activate(db, environment, existing.id);
          return existing;
        }
        const context: LoadContext = {
          snapshotIds: await loadSources(db, policy.sources),
          ingredientIds: await loadIngredients(db, [
            ...policy.medications.flatMap(({ ingredients }) =>
              ingredients.map(({ whoInn }) => whoInn)
            ),
            ...policy.regulations.flatMap(
              ({ targetIngredients }) => targetIngredients
            ),
          ]),
          sourcesById: new Map(
            policy.sources.map((source) => [source.id, source])
          ),
        };
        const medications = [];
        for (const medication of policy.medications) {
          medications.push(await loadMedication(db, medication, context));
        }
        const regulationVersionIds = [];
        for (const regulation of policy.regulations) {
          regulationVersionIds.push(
            await loadRegulation(db, regulation, context)
          );
        }
        const release = await db.policyRelease.create({
          data: {
            policyCommitSha: commitSha,
            reviewedOn: new Date(policy.reviewedOn),
            ...(changeProposalVersionId === undefined
              ? { creationPath: "INITIAL_SEED" }
              : {
                  creationPath: "CHANGE_PROPOSAL",
                  originChangeProposalVersionId: changeProposalVersionId,
                }),
            medications: { create: medications },
            regulations: {
              create: regulationVersionIds.map((regulationVersionId) => ({
                regulationVersionId,
              })),
            },
            coverage: {
              create: Object.entries(policy.coverage).flatMap(
                ([countryCode, areas]) =>
                  regulatoryAreas.map((area) => ({
                    countryCode,
                    area,
                    status: areas[area],
                  }))
              ),
            },
          },
          select: activeRelease,
        });
        if (environment !== undefined)
          await activate(db, environment, release.id);
        return release;
      },
      { timeout: 120_000 }
    );
}
