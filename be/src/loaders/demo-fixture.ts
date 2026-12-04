import { createHash } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";

export function demoFixture(key: string) {
  const hash = createHash("sha256").update(key).digest("hex");
  return {
    hash,
    policyCommitSha: hash.slice(0, 40),
    itemCode: hash.slice(0, 20),
    productName: `가상 정제 ${key}`,
    reviewedOn: new Date("2026-12-04"),
    url: "https://example.test/regulation",
  };
}

export async function seedDemoFixture(prisma: PrismaClient, key: string) {
  const { hash, policyCommitSha, itemCode, productName, reviewedOn, url } =
    demoFixture(key);
  return prisma.$transaction(async (db) => {
    const existing = await db.policyRelease.findUnique({
      where: { policyCommitSha },
    });
    if (existing) return existing;
    const medication = await db.medication.create({ data: { itemCode } });
    const catalogImport = await db.catalogImport.create({
      data: {
        sourceLocation: url,
        sourceSha256: hash,
        importedAt: reviewedOn,
        provider: "통합 테스트",
      },
    });
    const catalogEntry = await db.catalogEntry.create({
      data: {
        catalogImportId: catalogImport.id,
        medicationId: medication.id,
        itemCode,
        productName,
      },
    });
    const ingredient = await db.ingredient.create({
      data: { id: key, whoInn: key },
    });
    const version = await db.medicationVersion.create({
      data: {
        medicationId: medication.id,
        catalogEntryId: catalogEntry.id,
        contentSha256: hash,
        productName,
        medicationClass: "OTC",
        dosageForm: "정제",
        ingredients: {
          create: {
            ingredientId: ingredient.id,
            amount: 30,
            amountUnit: "mg",
            basisQuantity: 1,
            basisUnit: "tablet",
          },
        },
      },
    });
    const document = await db.sourceDocument.create({
      data: { id: key, authority: "가상 출처", url },
    });
    const snapshot = await db.sourceSnapshot.create({
      data: {
        sourceDocumentId: document.id,
        capturedAt: reviewedOn,
        sourceLocation: url,
        sourceSha256: hash,
      },
    });
    const regulation = await db.countryRegulation.create({
      data: { id: key },
    });
    const rule = await db.regulationVersion.create({
      data: {
        regulationId: regulation.id,
        contentSha256: hash,
        countryCode: "JP",
        direction: "IMPORT",
        effectiveFrom: reviewedOn,
        targetType: "INGREDIENTS",
        ruleType: "prohibited",
        parameters: {},
        targets: { create: { ingredientId: ingredient.id } },
        evidence: {
          create: { sourceSnapshotId: snapshot.id, locator: "제1조" },
        },
      },
    });
    const release = await db.policyRelease.create({
      data: {
        policyCommitSha,
        reviewedOn,
        creationPath: "INITIAL_SEED",
        medications: {
          create: {
            medicationId: medication.id,
            medicationVersionId: version.id,
          },
        },
        regulations: { create: { regulationVersionId: rule.id } },
      },
    });
    await db.serviceEnvironment.create({
      data: {
        id: key,
        activeReleaseId: release.id,
        activationGeneration: 1,
      },
    });
    return release;
  });
}
