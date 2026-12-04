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
