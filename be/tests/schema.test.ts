import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { expect, test } from "vitest";
import { PrismaClient } from "../src/generated/prisma/client.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const rollback = new Error("테스트 데이터 롤백");

test.skipIf(!databaseUrl)(
  "카탈로그 원본과 검토 품목의 관계를 보존한다",
  async () => {
    const prisma = new PrismaClient({
      adapter: new PrismaMariaDb(databaseUrl!),
    });
    try {
      await expect(
        prisma.$transaction(async (db) => {
          const source = {
            sourceLocation: "test/catalog.json",
            sourceSha256: "a".repeat(64),
            importedAt: new Date("2026-01-01T00:00:00Z"),
            provider: "식약처",
          };
          const collected = await db.catalogImport.create({ data: source });
          const first = await db.medication.create({
            data: { itemCode: "000000001" },
          });
          const second = await db.medication.create({
            data: { itemCode: "000000002" },
          });
          const original = {
            catalogImportId: collected.id,
            medicationId: first.id,
            itemCode: first.itemCode,
            productName: "같은 이름",
          };
          const entry = await db.catalogEntry.create({ data: original });
          await db.catalogEntry.create({
            data: {
              ...original,
              medicationId: second.id,
              itemCode: second.itemCode,
            },
          });

          const review = {
            medicationId: first.id,
            catalogEntryId: entry.id,
            contentSha256: "b".repeat(64),
            productName: "검토 품목",
            medicationClass: "OTC" as const,
          };
          const ingredient = await db.ingredient.create({
            data: { id: "test-paracetamol", whoInn: "paracetamol" },
          });
          const version = await db.medicationVersion.create({
            data: {
              ...review,
              ingredients: {
                create: {
                  ingredientId: ingredient.id,
                  amount: "2.5",
                  amountUnit: "mg",
                  basisQuantity: "1",
                  basisUnit: "tablet",
                },
              },
            },
          });
          const stored = await db.medicationVersion.findUniqueOrThrow({
            where: { id: version.id },
            include: {
              catalogEntry: { include: { catalogImport: true } },
              ingredients: { include: { ingredient: true } },
            },
          });
          expect(stored.catalogEntry.itemCode).toBe("000000001");
          expect(stored.catalogEntry.catalogImport.sourceSha256).toBe(
            source.sourceSha256
          );
          expect(stored.ingredients[0]?.ingredient.whoInn).toBe("paracetamol");
          expect(stored.ingredients[0]?.amount?.toString()).toBe("2.5");
          expect(
            await db.catalogEntry.count({
              where: { productName: original.productName },
            })
          ).toBe(2);

          await expect(
            db.catalogImport.create({ data: source })
          ).rejects.toMatchObject({ code: "P2002" });
          await expect(
            db.catalogEntry.create({ data: original })
          ).rejects.toMatchObject({ code: "P2002" });
          await expect(
            db.medicationVersion.create({
              data: { ...review, medicationId: second.id },
            })
          ).rejects.toMatchObject({ code: "P2003" });
          throw rollback;
        })
      ).rejects.toBe(rollback);
    } finally {
      await prisma.$disconnect();
    }
  }
);

test.skipIf(!databaseUrl)(
  "서비스 환경에서 규정과 품목 버전을 고정한 릴리스를 읽는다",
  async () => {
    const prisma = new PrismaClient({
      adapter: new PrismaMariaDb(databaseUrl!),
    });
    try {
      await expect(
        prisma.$transaction(async (db) => {
          const importBatch = await db.catalogImport.create({
            data: {
              sourceLocation: "test/release-catalog.json",
              sourceSha256: "c".repeat(64),
              importedAt: new Date("2026-01-01T00:00:00Z"),
              provider: "식약처",
            },
          });
          const medication = await db.medication.create({
            data: { itemCode: "000000003" },
          });
          const other = await db.medication.create({
            data: { itemCode: "000000004" },
          });
          const original = await db.catalogEntry.create({
            data: {
              catalogImportId: importBatch.id,
              medicationId: medication.id,
              itemCode: medication.itemCode,
              productName: "릴리스 품목",
            },
          });
          const ingredient = await db.ingredient.create({
            data: { id: "test-release-ingredient", whoInn: "ibuprofen" },
          });
          const review = {
            medicationId: medication.id,
            catalogEntryId: original.id,
            contentSha256: "d".repeat(64),
            productName: "검토 품목",
            medicationClass: "OTC" as const,
            ingredients: {
              create: {
                ingredientId: ingredient.id,
                amount: "200",
                amountUnit: "mg",
                basisQuantity: "1",
                basisUnit: "tablet",
              },
            },
          };
          const version = await db.medicationVersion.create({ data: review });
          const revised = await db.medicationVersion.create({
            data: { ...review, contentSha256: "e".repeat(64) },
          });
          const document = await db.sourceDocument.create({
            data: {
              id: "test-source",
              authority: "공식 기관",
              url: "https://example.test/regulation",
            },
          });
          const snapshot = await db.sourceSnapshot.create({
            data: {
              sourceDocumentId: document.id,
              capturedAt: new Date("2026-01-01T00:00:00Z"),
              sourceLocation: "test/source.pdf",
              sourceSha256: "f".repeat(64),
            },
          });
          const regulation = await db.countryRegulation.create({
            data: { id: "test-regulation" },
          });
          const regulationVersion = await db.regulationVersion.create({
            data: {
              regulationId: regulation.id,
              contentSha256: "1".repeat(64),
              countryCode: "JP",
              direction: "IMPORT",
              effectiveFrom: new Date("2026-01-01"),
              targetType: "INGREDIENTS",
              ruleType: "TEST_RULE",
              parameters: {},
              targets: { create: { ingredientId: ingredient.id } },
              evidence: {
                create: { sourceSnapshotId: snapshot.id, locator: "제1조" },
              },
            },
          });
          const releaseData = {
            policyCommitSha: "2".repeat(40),
            reviewedOn: new Date("2026-01-01"),
            creationPath: "INITIAL_SEED" as const,
          };
          const release = await db.policyRelease.create({
            data: {
              ...releaseData,
              medications: {
                create: {
                  medicationId: medication.id,
                  medicationVersionId: version.id,
                },
              },
              regulations: {
                create: { regulationVersionId: regulationVersion.id },
              },
            },
          });
          const environment = await db.serviceEnvironment.create({
            data: { id: "test-demo" },
          });
          expect(environment.activeReleaseId).toBeNull();
          expect(environment.activationGeneration).toBe(0);
          await db.serviceEnvironment.update({
            where: { id: environment.id },
            data: { activeReleaseId: release.id, activationGeneration: 1 },
          });
          const stored = await db.serviceEnvironment.findUniqueOrThrow({
            where: { id: environment.id },
            include: {
              activeRelease: {
                include: {
                  medications: true,
                  regulations: {
                    include: {
                      regulationVersion: {
                        include: {
                          targets: true,
                          evidence: { include: { sourceSnapshot: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          });
          expect(stored.activationGeneration).toBe(1);
          expect(
            stored.activeRelease?.medications[0]?.medicationVersionId
          ).toBe(version.id);
          const rule = stored.activeRelease?.regulations[0]?.regulationVersion;
          expect(rule?.targets[0]?.ingredientId).toBe(ingredient.id);
          expect(rule?.evidence[0]?.locator).toBe("제1조");
          expect(rule?.evidence[0]?.sourceSnapshot.sourceSha256).toBe(
            snapshot.sourceSha256
          );

          await expect(
            db.policyRelease.create({ data: releaseData })
          ).rejects.toMatchObject({ code: "P2002" });
          await expect(
            db.releaseMedication.create({
              data: {
                policyReleaseId: release.id,
                medicationId: medication.id,
                medicationVersionId: revised.id,
              },
            })
          ).rejects.toMatchObject({ code: "P2002" });
          await expect(
            db.releaseMedication.create({
              data: {
                policyReleaseId: release.id,
                medicationId: other.id,
                medicationVersionId: version.id,
              },
            })
          ).rejects.toMatchObject({ code: "P2003" });
          throw rollback;
        })
      ).rejects.toBe(rollback);
    } finally {
      await prisma.$disconnect();
    }
  }
);
