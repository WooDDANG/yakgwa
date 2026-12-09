import { randomUUID } from "node:crypto";
import type { CatalogImportInput } from "../entity/catalog.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";

/**
 * 카탈로그 적재본과 품목 행을 한 트랜잭션으로 적재한다. 같은 원본 해시의 적재본이 있으면
 * 다시 쓰지 않고 그 ID를 돌려준다. 실제 카탈로그 적재와 가상 시드가 함께 쓴다.
 */
export async function importCatalog(
  prisma: PrismaClient,
  {
    sourceLocation,
    sourceSha256,
    provider,
    importedAt,
    items,
  }: CatalogImportInput
) {
  const where = { sourceSha256 };
  const itemCodes = [...items.keys()].sort();
  const batchSize = 500;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(
        async (db) => {
          const existing = await db.catalogImport.findUnique({ where });
          if (existing) return { id: existing.id, reused: true };

          const catalog = await db.catalogImport.create({
            data: {
              sourceLocation,
              sourceSha256,
              importedAt,
              provider,
            },
          });
          for (let offset = 0; offset < itemCodes.length; offset += batchSize) {
            const batch = itemCodes.slice(offset, offset + batchSize);
            await db.medication.createMany({
              data: batch.map((itemCode) => ({ itemCode })),
              skipDuplicates: true,
            });
            const medications = await db.medication.findMany({
              where: { itemCode: { in: batch } },
              select: { id: true, itemCode: true },
            });
            if (medications.length !== batch.length) {
              throw new Error(
                "품목기준코드에 대응하는 의약품 행이 누락됐습니다."
              );
            }
            const entries = medications.map(({ id, itemCode }) => {
              const { mfds, mfdsIngredients, ...item } = items.get(itemCode)!;
              return {
                entry: {
                  ...item,
                  ...mfds,
                  id: randomUUID(),
                  medicationId: id,
                  catalogImportId: catalog.id,
                },
                ingredients: mfdsIngredients ?? [],
              };
            });
            await db.catalogEntry.createMany({
              data: entries.map(({ entry }) => entry),
            });
            await db.catalogEntryIngredient.createMany({
              data: entries.flatMap(({ entry, ingredients }) =>
                ingredients.map((ingredient) => ({
                  ...ingredient,
                  id: randomUUID(),
                  catalogEntryId: entry.id,
                }))
              ),
            });
          }
          return { id: catalog.id, reused: false };
        },
        { isolationLevel: "ReadCommitted", timeout: 300_000 }
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      if (error.code === "P2002") {
        const existing = await prisma.catalogImport.findUnique({ where });
        if (existing) return { id: existing.id, reused: true };
      }
      if (error.code !== "P2034" || attempt >= 3) throw error;
    }
  }
}
