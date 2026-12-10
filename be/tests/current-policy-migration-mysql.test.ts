import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type {
  AssessmentBatch,
  AssessmentMedicationData,
  AssessmentPolicy,
} from "../src/entity/assessment.js";
import { currentAssessmentBatch } from "../src/entity/current-policy.js";
import type { PolicySourceSet } from "../src/entity/policy-source.js";
import type { Prisma, PrismaClient } from "../src/generated/prisma/client.js";
import { migrateCurrentPolicy } from "../src/repositories/current-policy-migration.js";
import { readCurrentPolicy } from "../src/repositories/current-policy.js";
import { readReleaseAssessments } from "../src/repositories/mysql.js";
import { storePolicyRelease } from "../src/repositories/policy-release.js";
import {
  assessGolden,
  project,
  type GoldenRequest,
} from "./support/golden-judgement.js";
import { withTestPrisma } from "./support/mysql.js";

/** golden fixture(#494)를 릴리스로 적재하고 현재 정책으로 이행해 구/신 경로의 판정을 비교한다(#497). */
function fixture<T>(name: string): T {
  const url = new URL(`./fixtures/golden-judgement/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

const golden = fixture<{
  policy: AssessmentPolicy;
  medications: Record<string, AssessmentMedicationData>;
}>("policy-batch.json");
const { cases } = fixture<{
  cases: (GoldenRequest & {
    id: string;
    expected: ReturnType<typeof project>;
  })[];
}>("current-behavior.json");

const rollback = new Error("rollback");
const key = randomUUID().slice(0, 8);

/** golden 판정 입력을 정책 원본으로 되돌린다. 출처 ID의 순서는 fixture의 근거 순서를 따른다. */
function goldenSource(
  itemCodes: Map<string, string>,
  catalogSha256: string
): PolicySourceSet {
  const sources: unknown[] = [];
  const regulations = golden.policy.rules.map((rule, r) => ({
    id: rule.id,
    countryCode: "JP",
    direction: "IMPORT",
    effectiveFrom: rule.effectiveFrom!,
    effectiveTo: rule.effectiveTo ?? null,
    targetType: rule.targetType,
    targetMedicationClass: rule.targetMedicationClass,
    targetDestinationClass: rule.targetDestinationClass ?? null,
    ingredientGroupName: rule.targetType === "INGREDIENTS" ? rule.id : null,
    targetIngredients: rule.targetIngredientIds,
    ruleType: rule.type,
    parameters: rule.parameters,
    nextActions: rule.nextActions ?? undefined,
    evidence: rule.evidence.map(({ url, authority, checkedOn, ...item }, e) => {
      const id = `golden-${key}-${r}-${String(e).padStart(3, "0")}`;
      sources.push({
        id,
        url,
        authority,
        snapshot: {
          sha256: "a".repeat(64),
          capturedAt: `${checkedOn}T00:00:00Z`,
          location: id,
        },
      });
      return { sourceId: id, ...item };
    }),
  }));
  // 검토일에 효력이 없는 규정(미래·폐지)은 옮기지 않아야 한다.
  const inactive = [
    { id: `future-${key}`, effectiveFrom: "2999-01-01" },
    {
      id: `repealed-${key}`,
      effectiveFrom: "2000-01-01",
      effectiveTo: "2000-12-31",
    },
  ].map((dates) => ({
    ...regulations[0]!,
    ingredientGroupName: null,
    ...dates,
  }));
  const medications = Object.entries(golden.medications).map(
    ([name, data]) => ({
      itemCode: itemCodes.get(name)!,
      catalogSha256,
      productName: data.productName,
      imageUrl: data.imageUrl,
      medicationClass: data.medicationClass,
      dosageForm: data.dosageForm,
      maxDaily: data.maxDaily,
      unitTotal: data.unitTotal,
      destinationClasses: data.destinationClasses ?? undefined,
      ingredients: data.ingredients,
    })
  );
  return {
    reviewedOn: golden.policy.reviewedOn,
    coverage: { JP: golden.policy.coverage! },
    classifications: { JP: golden.policy.ingredientClassificationList! },
    ingredientLinks: {},
    jpReference: null,
    sources,
    medications,
    regulations: [...regulations, ...inactive],
  } as unknown as PolicySourceSet;
}

async function loadGoldenRelease(db: Prisma.TransactionClient) {
  const catalogSha256 = randomUUID().replaceAll("-", "").repeat(2);
  const catalogImport = await db.catalogImport.create({
    data: {
      sourceLocation: key,
      sourceSha256: catalogSha256,
      importedAt: new Date("2026-12-10"),
      provider: "이행 시험",
    },
  });
  const itemCodes = new Map<string, string>();
  const medicationIds = new Map<string, string>();
  for (const [name, data] of Object.entries(golden.medications)) {
    const itemCode = `${randomInt(1_000_000_000)}-${itemCodes.size}`;
    const { id } = await db.medication.create({ data: { itemCode } });
    await db.catalogEntry.create({
      data: {
        catalogImportId: catalogImport.id,
        medicationId: id,
        itemCode,
        productName: data.productName,
      },
    });
    itemCodes.set(name, itemCode);
    medicationIds.set(name, id);
  }
  // 적재기의 트랜잭션을 시험 트랜잭션 안에서 실행해 끝에 함께 되돌린다.
  const nested = {
    $transaction: (run: (tx: Prisma.TransactionClient) => unknown) => run(db),
  } as unknown as PrismaClient;
  const release = await storePolicyRelease(nested, {
    commitSha: randomUUID().replaceAll("-", ""),
    policy: goldenSource(itemCodes, catalogSha256),
    environment: `migration-${key}`,
  });
  return { releaseId: release.id, medicationIds };
}

/** golden 품목 이름으로 판정할 수 있게 판정 입력의 키를 바꾼다. */
const byName = (batch: AssessmentBatch, ids: Map<string, string>) =>
  Object.fromEntries(
    [...ids].map(([name, id]) => [name, batch.medications.get(id)!])
  );

const hasBlankInn = (name: string) =>
  golden.medications[name]!.ingredients.some(({ whoInn }) => !whoInn);

/** 새 모델에 없는 값(정책 버전·커밋·시행일)을 뺀다. */
const comparable = (result: object): unknown =>
  JSON.parse(
    JSON.stringify(result, (name, value: unknown) =>
      /^(policyVersion|policyCommitSha|effectiveFrom|effectiveTo)$/.test(name)
        ? undefined
        : value
    )
  );

describe.skipIf(!process.env.TEST_DATABASE_URL)("현재 정책 이행", () => {
  test("golden 전체에서 구/신 경로의 판정이 같고, 한 번만 적재한다", async () => {
    await withTestPrisma(async (prisma) => {
      await prisma
        .$transaction(
          async (db) => {
            await db.currentRegulation.deleteMany();
            await db.currentIngredientGroup.deleteMany();
            await db.currentMedication.deleteMany();
            await db.currentCountryPolicy.deleteMany();
            await db.currentPolicyState.deleteMany();
            const { releaseId, medicationIds } = await loadGoldenRelease(db);

            const plan = await migrateCurrentPolicy(db, {});
            expect(plan.releaseId).toBe(releaseId);
            expect(plan.included).toHaveLength(golden.policy.rules.length);
            expect(plan.excluded.map((r) => r.regulationId)).toEqual([
              `future-${key}`,
              `repealed-${key}`,
            ]);
            expect(await readCurrentPolicy(db)).toBeNull();
            await expect(
              migrateCurrentPolicy(db, { releaseId: randomUUID(), apply: true })
            ).rejects.toThrow("가장 최근");

            await migrateCurrentPolicy(db, { releaseId, apply: true });
            const next = currentAssessmentBatch(
              (await readCurrentPolicy(db))!,
              "JP"
            );
            const old = (await readReleaseAssessments(
              db,
              releaseId,
              [...medicationIds.values()],
              "JP"
            ))!;
            // 구 경로의 기준 ID(규정 버전 UUID)를 규정 ID로 바꾼다.
            const regulationIds = new Map(
              (await db.regulationVersion.findMany()).map((v) => [
                v.id,
                v.regulationId,
              ])
            );
            const oldPolicy = {
              ...old.policy,
              rules: old.policy.rules.map((rule) => ({
                ...rule,
                id: regulationIds.get(rule.id)!,
              })),
            };
            for (const item of cases) {
              const before = assessGolden(
                oldPolicy,
                byName(old, medicationIds),
                item
              );
              const after = assessGolden(
                next.policy,
                byName(next, medicationIds),
                item
              );
              expect(comparable(after), item.id).toEqual(comparable(before));
              // DB의 성분 ID는 WHO INN이라, INN이 빈 합성 품목은 golden의 성분 ID를 담지 못한다.
              if (!item.medications.some((m) => hasBlankInn(m.medicationId)))
                expect(project(after), item.id).toEqual(item.expected);
            }

            await expect(
              migrateCurrentPolicy(db, { releaseId, apply: true })
            ).rejects.toThrow("이미");
            throw rollback;
          },
          { timeout: 60_000 }
        )
        .catch((error) => {
          if (error !== rollback) throw error;
        });
    });
  }, 90_000);
});
